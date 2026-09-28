/**
 * @qord/clip-player (inline-clips_20260924): framework-free QOV clip
 * playback core shared by the chat inline cards and the /c/<id> share
 * page. Three pieces:
 *   - parseClipLinks: finds clip share links in chat text (no regex soup
 *     over prose — whitespace tokens, punctuation-stripped, strict path).
 *   - fetchClipMeta: the public, identity-free /clips/<id>/meta endpoint.
 *   - ClipPlayerController: the decode/play/pause/seek state machine.
 *     Timer-driven (never rAF — background tabs stall rAF); the caller
 *     paints frames through onFrame, so any surface (canvas element,
 *     Svelte binding, test spy) works. Source/decoder are injectable for
 *     node tests. Envelope-only: bytes are range-fetched and decoded,
 *     never mutated.
 */
import { HttpRangeDataSource } from '@qord/protocol';
import { QovStreamingDecoder, QoaDecoder, type StreamDataSource } from '@qord/qov';

/** The share-id grammar the server mints: 8-char Crockford base32 (no
 * I/L/O/U). Kept in one place so scanner and server can't drift apart. */
const CLIP_ID_CLASS = '[0-9A-HJKMNP-TV-Z]';
const CLIP_PATH = new RegExp(`^/c/(${CLIP_ID_CLASS}{8})$`);

export interface ClipLinkRef {
  shareId: string;
}

/**
 * Scans chat text for clip share links: same-origin `/c/<id>` paths and
 * absolute URLs whose path is exactly `/c/<id>`. Distinct ids in
 * occurrence order; duplicates collapse. Anything else in the text is
 * ignored — links wrapped in punctuation or quotes still parse.
 */
export function parseClipLinks(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[("'<[]+/, '').replace(/[)"'>,.;:!?\]]+$/, '');
    let path: string | null = null;
    if (/^https?:\/\//i.test(token)) {
      try {
        path = new URL(token).pathname;
      } catch {
        path = null;
      }
    } else if (token.startsWith('/')) {
      path = token;
    }
    if (path === null) continue;
    const match = CLIP_PATH.exec(path);
    if (match && !seen.has(match[1])) {
      seen.add(match[1]);
      ids.push(match[1]);
    }
  }
  return ids;
}

/** Public clip metadata — the /meta endpoint exposes room/date/size/
 * duration only, deliberately identity-free. */
export interface ClipMeta {
  room: string;
  createdAt: number;
  durationMs: number;
  sizeBytes: number;
}

export async function fetchClipMeta(fetchFn: typeof fetch, shareId: string): Promise<ClipMeta | null> {
  try {
    const response = await fetchFn(`/clips/${shareId}/meta`);
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<ClipMeta>;
    if (typeof body.room !== 'string' || typeof body.durationMs !== 'number') return null;
    return {
      room: body.room,
      createdAt: body.createdAt ?? 0,
      durationMs: body.durationMs,
      sizeBytes: body.sizeBytes ?? 0,
    };
  } catch {
    return null;
  }
}

/** Source surface the controller needs: StreamDataSource plus the
 * length-probing init() that HttpRangeDataSource (and the /c page) use. */
export type ClipSourceLike = StreamDataSource & { init(): Promise<boolean> };

/** Minimal decoder surface the controller needs (QovStreamingDecoder
 * satisfies it; tests inject stubs). getFileStats is optional — present on
 * the real decoder; the audio plan builds only when it exists. */
export interface ClipDecoderLike {
  frameCount: number;
  buildIndex(deep: boolean): Promise<void>;
  getHeader(): { width: number; height: number; audioChannels: number; audioRate: number } | null;
  decodeFrame(index: number): Promise<{ pixels: Uint8ClampedArray; timestamp?: number } | null>;
  getFileStats?(): {
    chunks: Array<{ offset: number; size: number; timestamp: number; type: number }>;
  } | null;
}

/** The QOV audio chunk type byte (video frame types live below it). */
export const CLIP_CHUNK_AUDIO = 0x10;

/** One decoded-frame-adjacent audio entry from a mixed file (mixed-
 * recordings_20260925): raw payload + codec flags — the sink decides how
 * to decode (QOA inline, Opus via WebCodecs when present). */
export interface ClipAudioEvent {
  /** Chunk timestamp in µs (the file's audio timeline). */
  timestampUs: number;
  /** AUDIO chunk codec flags: 0 = native QOA, 1 = Opus passthrough. */
  flags: number;
  payload: Uint8Array;
  rate: number;
}

export type ClipPlayerState = 'idle' | 'loading' | 'missing' | 'error' | 'ready' | 'playing';

export interface ClipPlayerOptions {
  shareId: string;
  fetch?: typeof fetch;
  /** Defaults to the sessionless /clips/<id>/bytes range endpoint. */
  createSource?: (shareId: string) => ClipSourceLike;
  /** Defaults to the real QovStreamingDecoder; tests inject stubs. */
  createDecoder?: (source: ClipSourceLike) => Promise<ClipDecoderLike>;
  onState?: (state: ClipPlayerState) => void;
  /** Paint callback: decoded frame + header, per frame advance. */
  onFrame?: (frame: { pixels: Uint8ClampedArray }, header: { width: number; height: number }, index: number) => void;
  /** Mixed-file audio (mixed-recordings_20260925): fires as the playhead
   * crosses each AUDIO chunk, in file order. The sink decodes + schedules. */
  onAudio?: (event: ClipAudioEvent) => void;
  /** Frame pacing (ms). 33 ≈ 30 fps, matching the /c page. */
  tickMs?: number;
}

export class ClipPlayerController {
  private readonly options: ClipPlayerOptions;
  private decoder: ClipDecoderLike | null = null;
  private source: ClipSourceLike | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private cursor = 0;
  private playerState: ClipPlayerState = 'idle';
  private painting = false;
  private loadedMeta: ClipMeta | null = null;
  /** Mixed-file audio plan (file order) + the next unfired entry. */
  private audioPlan: ClipAudioEvent[] = [];
  private audioCursor = 0;

  constructor(options: ClipPlayerOptions) {
    this.options = options;
  }

  get state(): ClipPlayerState {
    return this.playerState;
  }

  get frameCount(): number {
    return this.decoder?.frameCount ?? 0;
  }

  get frameIndex(): number {
    return this.cursor;
  }

  /** Public clip metadata once load() succeeded; null before/after failure. */
  get meta(): ClipMeta | null {
    return this.loadedMeta;
  }

  private setState(state: ClipPlayerState): void {
    this.playerState = state;
    this.options.onState?.(state);
  }

  /** Loads meta + the byte index. False means the card should show
   * missing (deleted/revoked) or error — the state says which. */
  async load(): Promise<boolean> {
    this.setState('loading');
    const fetchFn = this.options.fetch ?? ((input: RequestInfo | URL) => fetch(input));
    const meta = await fetchClipMeta(fetchFn as typeof fetch, this.options.shareId);
    if (meta === null) {
      this.setState('missing');
      return false;
    }
    this.loadedMeta = meta;
    try {
      const source =
        this.options.createSource?.(this.options.shareId) ??
        new HttpRangeDataSource({ url: `/clips/${this.options.shareId}/bytes` });
      if (!(await source.init())) {
        this.setState('error');
        return false;
      }
      this.source = source;
      const decoder =
        this.options.createDecoder?.(source) ??
        Promise.resolve(
          new QovStreamingDecoder(source) as unknown as ClipDecoderLike,
        );
      this.decoder = await decoder;
      await this.decoder.buildIndex(false);
      await this.buildAudioPlan();
    } catch {
      this.setState('error');
      return false;
    }
    if (this.decoder.frameCount < 1) {
      this.setState('error');
      return false;
    }
    this.cursor = 0;
    this.audioCursor = 0;
    await this.paint(0);
    this.setState('ready');
    return true;
  }

  /** Reads AUDIO chunks out of the indexed stream (envelope-only: header
   * bytes for flags, payload verbatim). Files without audio yield an empty
   * plan; missing getFileStats (stub decoders) skips audio entirely. */
  private async buildAudioPlan(): Promise<void> {
    this.audioPlan = [];
    this.audioCursor = 0;
    if (!this.options.onAudio || !this.decoder || !this.source) return;
    const stats = this.decoder.getFileStats?.() ?? null;
    const header = this.decoder.getHeader();
    if (!stats || !header || header.audioChannels <= 0) return;
    for (const chunk of stats.chunks) {
      if (chunk.type !== CLIP_CHUNK_AUDIO) continue;
      try {
        const head = await this.source.read(chunk.offset, 10);
        const payload = head && head.length >= 10
          ? await this.source.read(chunk.offset + 10, chunk.size - 10)
          : null;
        if (!head || !payload) continue;
        this.audioPlan.push({
          timestampUs: chunk.timestamp,
          flags: head[1] ?? 0,
          payload: new Uint8Array(payload),
          rate: header.audioRate,
        });
      } catch {
        // unreadable chunk — skip it honestly
      }
    }
  }

  /** Play (or replay from the top when already at the end). */
  play(): void {
    if (this.playerState !== 'ready' || !this.decoder) return;
    if (this.cursor >= this.decoder.frameCount - 1) {
      this.cursor = 0; // replay
      this.audioCursor = 0;
    }
    this.setState('playing');
    const tick = (): void => {
      if (!this.decoder) return;
      if (this.cursor >= this.decoder.frameCount - 1) {
        this.pause();
        return;
      }
      // Skip a tick while the previous decode is still in flight — a slow
      // decode must never paint frames out of order.
      if (this.painting) return;
      this.cursor++;
      this.painting = true;
      void this.paint(this.cursor).finally(() => {
        this.painting = false;
      });
    };
    this.ticker = setInterval(tick, this.options.tickMs ?? 33);
  }

  pause(): void {
    if (this.ticker !== null) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    if (this.playerState === 'playing') this.setState('ready');
  }

  /** Scrub to a frame (clamped); scrubbing pauses, like every qord player. */
  seekFrame(index: number): void {
    this.pause();
    if (!this.decoder) return;
    const clamped = Math.max(0, Math.min(index, this.decoder.frameCount - 1));
    this.cursor = clamped;
    this.syncAudioCursor(clamped);
    void this.paint(clamped);
  }

  /** Stops the ticker and drops the decoder — chat cards call this when
   * unmounted so nothing keeps decoding off-screen. */
  dispose(): void {
    this.pause();
    this.decoder = null;
    this.source = null;
    this.audioPlan = [];
    this.audioCursor = 0;
    this.playerState = 'idle';
  }

  private async paint(index: number): Promise<void> {
    if (!this.decoder) return;
    const frame = await this.decoder.decodeFrame(index);
    const header = this.decoder.getHeader();
    if (!frame || !header) return;
    // Mixed-file audio: fire plan entries the playhead crossed — only
    // while playing (load/seek paints must stay silent).
    if (this.options.onAudio && this.playerState === 'playing') {
      const frameUs = frame.timestamp ?? 0;
      while (
        this.audioCursor < this.audioPlan.length
        && this.audioPlan[this.audioCursor]!.timestampUs <= frameUs
      ) {
        this.options.onAudio(this.audioPlan[this.audioCursor]!);
        this.audioCursor++;
      }
    }
    this.options.onFrame?.(frame, header, index);
  }

  /** After a seek, the next audio entry is the first at-or-after the new
   * frame position (skipped audio stays skipped — no burst on resume). */
  private syncAudioCursor(frameIndex: number): void {
    if (!this.decoder) return;
    void this.decoder.decodeFrame(frameIndex).then((frame) => {
      if (!frame) return;
      const frameUs = frame.timestamp ?? 0;
      this.audioCursor = this.audioPlan.findIndex((e) => e.timestampUs >= frameUs);
      if (this.audioCursor < 0) this.audioCursor = this.audioPlan.length;
    });
  }
}

/** Browser audio playback for mixed clips (mixed-recordings_20260925):
 * decodes the AUDIO chunks the controller fires — QOA inline, Opus via
 * WebCodecs when present — and schedules them through WebAudio. Node-safe:
 * without AudioContext the sink counts events and drops payloads (tests
 * assert scheduling logic, not sound). */
export interface ClipAudioSink {
  handle(event: ClipAudioEvent): void;
  /** Stops scheduled sources (pause/seek/end). */
  reset(): void;
  readonly handled: number;
}

export function createClipAudioSink(): ClipAudioSink {
  let handled = 0;
  const ctxAvailable = typeof AudioContext !== 'undefined';
  let ctx: AudioContext | null = null;
  const scheduled: AudioBufferSourceNode[] = [];
  const qoaDecoders = new Map<number, import('@qord/qov').QoaDecoder>();
  let opus: AudioDecoder | null = null;

  const ensureCtx = (): AudioContext | null => (ctxAvailable ? (ctx ??= new AudioContext()) : null);

  return {
    get handled(): number {
      return handled;
    },
    reset(): void {
      for (const node of scheduled.splice(0)) {
        try {
          node.stop();
        } catch {
          // already finished
        }
      }
    },
    handle(event: ClipAudioEvent): void {
      handled++;
      const dest = ensureCtx();
      if (!dest) return;
      void dest.resume();
      const schedule = (samples: Float32Array<ArrayBuffer>, rate: number): void => {
        const buffer = dest.createBuffer(1, samples.length, rate);
        buffer.copyToChannel(samples, 0);
        const node = dest.createBufferSource();
        node.buffer = buffer;
        node.connect(dest.destination);
        node.start(dest.currentTime + 0.01);
        scheduled.push(node);
      };
      if (event.flags === 0) {
        // QOA: per-rate decoder instances (frames carry their own rate).
        let qoa = qoaDecoders.get(event.rate);
        if (!qoa) {
          qoa = new QoaDecoder();
          qoaDecoders.set(event.rate, qoa);
        }
        const frame = qoa.decodeFrame(event.payload);
        if (frame && frame.samples.length > 0) {
          schedule(
            new Float32Array(frame.samples) as Float32Array<ArrayBuffer>,
            frame.header.samplerate || event.rate || 16_000,
          );
        }
        return;
      }
      // Opus passthrough via WebCodecs (browser-only).
      if (typeof AudioDecoder === 'undefined') return;
      opus ??= new AudioDecoder({
        output: (audio) => {
          const copy = new Float32Array(audio.numberOfFrames) as Float32Array<ArrayBuffer>;
          audio.copyTo(copy, { planeIndex: 0, format: 'f32-planar' });
          schedule(copy, audio.sampleRate);
          audio.close();
        },
        error: () => {},
      });
      if (opus.state === 'unconfigured') {
        opus.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
      }
      try {
        opus.decode(new EncodedAudioChunk({ type: 'key', timestamp: event.timestampUs, data: event.payload }));
      } catch {
        // undecodable chunk — skip honestly
      }
    },
  };
}
