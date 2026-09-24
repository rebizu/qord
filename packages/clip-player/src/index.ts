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
import { QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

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
 * satisfies it; tests inject stubs). */
export interface ClipDecoderLike {
  frameCount: number;
  buildIndex(deep: boolean): Promise<void>;
  getHeader(): { width: number; height: number; audioChannels: number; audioRate: number } | null;
  decodeFrame(index: number): Promise<{ pixels: Uint8ClampedArray } | null>;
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
  /** Frame pacing (ms). 33 ≈ 30 fps, matching the /c page. */
  tickMs?: number;
}

export class ClipPlayerController {
  private readonly options: ClipPlayerOptions;
  private decoder: ClipDecoderLike | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private cursor = 0;
  private playerState: ClipPlayerState = 'idle';
  private painting = false;
  private loadedMeta: ClipMeta | null = null;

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
      const decoder =
        this.options.createDecoder?.(source) ??
        Promise.resolve(
          new QovStreamingDecoder(source) as unknown as ClipDecoderLike,
        );
      this.decoder = await decoder;
      await this.decoder.buildIndex(false);
    } catch {
      this.setState('error');
      return false;
    }
    if (this.decoder.frameCount < 1) {
      this.setState('error');
      return false;
    }
    this.cursor = 0;
    await this.paint(0);
    this.setState('ready');
    return true;
  }

  /** Play (or replay from the top when already at the end). */
  play(): void {
    if (this.playerState !== 'ready' || !this.decoder) return;
    if (this.cursor >= this.decoder.frameCount - 1) this.cursor = 0; // replay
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
    void this.paint(clamped);
  }

  /** Stops the ticker and drops the decoder — chat cards call this when
   * unmounted so nothing keeps decoding off-screen. */
  dispose(): void {
    this.pause();
    this.decoder = null;
    this.playerState = 'idle';
  }

  private async paint(index: number): Promise<void> {
    if (!this.decoder) return;
    const frame = await this.decoder.decodeFrame(index);
    const header = this.decoder.getHeader();
    if (!frame || !header) return;
    this.options.onFrame?.(frame, header, index);
  }
}
