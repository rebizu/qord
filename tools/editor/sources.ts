/**
 * Editor sources (editor-polish_20260925 phase 1, extracted verbatim from
 * page.ts): source probing + decode — the range decoder per source, the
 * audio codec branch (Opus passthrough or native QOA), and the catalog
 * types the timeline and preview consume.
 */
import { HttpRangeDataSource } from '@qord/protocol';
import { QovStreamingDecoder, QoaDecoder } from '@qord/qov';
import { chunkIndexAt, classifyMedia, probeSpanUs, probeT0Us, type EditSourceRef, type MediaKind, type ProbeChunk } from '@qord/editor';

export const CHUNK_AUDIO = 0x10;
export const CHUNK_FLAG_OPUS = 0x01;

export function readSession(): string {
  // The session lives in origin-scoped storage (federation-client_20260928)
  // — the /edit page is same-origin, so the issuing origin IS location.
  // origin. The legacy key stays as a fallback for pre-federation profiles
  // that reach the editor before the app migrates them.
  const session = localStorage.getItem(`qord.${location.origin}.session`)
    ?? localStorage.getItem('qord.session');
  if (!session) throw new Error('not signed in — open qord and sign in first');
  return session;
}

export interface AudioTrack {
  /** Contiguous mono PCM — always a freshly built, ArrayBuffer-backed array. */
  samples: Float32Array<ArrayBuffer>;
  rate: number;
}

/** Decodes recorded audio chunks (Opus passthrough or native QOA) into one
 * mono PCM buffer — the receiver's codec branch, offline. */
export async function decodeAudioChunks(
  chunks: Array<{ flags: number; payload: Uint8Array }>,
): Promise<AudioTrack | null> {
  const pieces: Array<{ samples: Float32Array<ArrayBuffer>; rate: number }> = [];
  let opus: AudioDecoder | null = null;
  const opusOut: Float32Array<ArrayBuffer>[] = [];
  let opusRate = 48_000;
  try {
    for (const { flags, payload } of chunks) {
      if (flags === CHUNK_FLAG_OPUS) {
        if (!opus) {
          opus = new AudioDecoder({
            output: (audio) => {
              const copy = new Float32Array(audio.numberOfFrames);
              audio.copyTo(copy, { planeIndex: 0, format: 'f32-planar' });
              opusOut.push(copy);
              opusRate = audio.sampleRate;
              audio.close();
            },
            error: () => {},
          });
          opus.configure({ codec: 'opus', sampleRate: 48_000, numberOfChannels: 1 });
        }
        // WebCodecs chunk init takes `type` (key/delta) — `format` is not a
        // member and audio frames are all keyframes.
        opus.decode(new EncodedAudioChunk({
          type: 'key',
          timestamp: 0,
          data: payload,
        }));
      } else {
        const frame = new QoaDecoder().decodeFrame(payload);
        if (frame) pieces.push({ samples: new Float32Array(frame.samples), rate: frame.header.samplerate });
      }
    }
    if (opus) await opus.flush();
  } finally {
    try { opus?.close(); } catch { /* already closed */ }
  }
  if (opusOut.length > 0) pieces.push({ samples: concatFloat32(opusOut), rate: opusRate });
  if (pieces.length === 0) return null;
  return { samples: concatFloat32(pieces.map((p) => p.samples)), rate: pieces[0]!.rate };
}

export function concatFloat32(parts: Float32Array<ArrayBuffer>[]): Float32Array<ArrayBuffer> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const all = new Float32Array(total);
  let off = 0;
  for (const part of parts) {
    all.set(part, off);
    off += part.length;
  }
  return all;
}

/** One probed source file. The lane kind is CONTENT-classified
 * (mixed-recordings_20260925): `classifyMedia` scans the chunk types across
 * the whole index — `mixed` requires evidence of BOTH media, because the
 * header alone lies (video publishers declare audio channels even for
 * video-only streams). The index also carries chunk timestamps, and audio
 * AND mixed files pre-decode their audio to PCM (Opus passthrough via
 * WebCodecs, native QOA via the pure-TS decoder). Decoders are shared per
 * source — decodeFrame(index) is position-free. */
export class SourceMedia {
  readonly decoder: QovStreamingDecoder;
  private readonly source: HttpRangeDataSource;
  /** The member-gated URL (token included) — the range source's HEAD/GET
   * and the raw chunk reads all go through it. */
  private readonly url: string;
  mediaKind: MediaKind = 'video';
  durationUs = 0;
  /** The first media chunk's absolute timestamp — trim positions are
   * content time and must be rebased by this when seeking/decoding. */
  t0Us = 0;
  audio: AudioTrack | null = null;

  private constructor(decoder: QovStreamingDecoder, source: HttpRangeDataSource, url: string) {
    this.decoder = decoder;
    this.source = source;
    this.url = url;
  }

  static async open(basePath: string, token: string): Promise<SourceMedia> {
    const url = `${basePath}?token=${encodeURIComponent(token)}`;
    const source = new HttpRangeDataSource({ url });
    if (!(await source.init())) throw new Error(`source unreachable: ${url}`);
    const decoder = new QovStreamingDecoder(source);
    await decoder.parseHeader();
    await decoder.buildIndex(false);
    const media = new SourceMedia(decoder, source, url);
    const header = decoder.getHeader();
    const stats = decoder.getFileStats();
    // Honest durations (editor-qol_20261001): span, not last stamp — a
    // bot's stream-uptime file reports its real length, a zero-based file
    // is unchanged. t0 rides along for t0-relative decode mapping.
    media.t0Us = probeT0Us((stats?.chunks ?? []) as ProbeChunk[]);
    media.durationUs = probeSpanUs((stats?.chunks ?? []) as ProbeChunk[]);
    // Lane discriminator (mixed-recordings_20260925): the header alone lies
    // — video publishers declare audio channels in their header even for
    // video-only streams (the encoder always initializes audio params).
    // The chunk types across the WHOLE index are the truth: video frame
    // types live below 0x10 (AUDIO), and `mixed` requires evidence of both
    // (first-chunk sniffing missed audio landing later in the stream).
    const types = stats ? stats.chunks.map((c) => c.type) : [];
    if (types.length > 0) {
      const kind = classifyMedia(types);
      media.mediaKind = kind;
      if (kind === 'video') return media;
      media.audio = await media.readAudioTrack();
      return media;
    }
    if (header && header.audioChannels > 0) {
      media.mediaKind = 'audio';
      media.audio = await media.readAudioTrack();
    }
    return media;
  }

  private async readBytes(offset: number, size: number): Promise<Uint8Array | null> {
    // QovStreamingDecoder exposes no raw chunk read; the recording's range
    // endpoint serves the slice directly (member-gated, 206).
    const res = await fetch(this.url, {
      headers: { Range: `bytes=${offset}-${offset + size - 1}` },
    });
    if (!res.ok && res.status !== 206) return null;
    return new Uint8Array(await res.arrayBuffer());
  }

  private async readAudioTrack(): Promise<AudioTrack | null> {
    const stats = this.decoder.getFileStats();
    if (!stats || stats.chunks.length === 0) return null;
    // One bulk range read over the whole chunk span — per-chunk fetches on a
    // long recording meant a minute of probing before the page was usable.
    const first = stats.chunks[0]!;
    const last = stats.chunks[stats.chunks.length - 1]!;
    const bytes = await this.readBytes(first.offset, last.offset + last.size - first.offset);
    if (bytes === null) return null;
    const chunks: Array<{ flags: number; payload: Uint8Array }> = [];
    for (const chunk of stats.chunks) {
      const at = chunk.offset - first.offset;
      if (bytes[at] !== CHUNK_AUDIO) continue;
      const length = (bytes[at + 2] << 24) | (bytes[at + 3] << 16) | (bytes[at + 4] << 8) | bytes[at + 5];
      chunks.push({ flags: bytes[at + 1]!, payload: bytes.subarray(at + 10, at + 10 + length) });
    }
    return decodeAudioChunks(chunks);
  }
}

export interface CatalogSource {
  source: EditSourceRef;
  label: string;
  media: SourceMedia;
  mediaKind: MediaKind;
  durationUs: number;
}

export function durationsOf(catalog: CatalogSource[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const entry of catalog) {
    map[entry.source.kind === 'recording' ? `recording:${entry.source.id}` : `clip:${entry.source.shareId}`] =
      entry.durationUs;
  }
  return map;
}

export function sameSource(a: EditSourceRef, b: EditSourceRef): boolean {
  return a.kind === b.kind && a.kind === 'recording' && b.kind === 'recording'
    ? a.id === b.id
    : a.kind === 'clip' && b.kind === 'clip' && a.shareId === b.shareId;
}

export function sourceKeyOf(source: EditSourceRef): string {
  return source.kind === 'recording' ? `recording:${source.id}` : `clip:${source.shareId}`;
}

/** Binary-searches the chunk index whose timestamp is the newest ≤ us. */
/** Newest chunk whose t0-relative timestamp ≤ us (editor-qol_20261001):
 * delegates to @qord/editor's chunkIndexAt — `us` is CONTENT time, so
 * publishers that stamp from their own clock (bot stream-uptime) map
 * honestly. Pass the source's t0Us; 0 keeps the old absolute behavior. */
export function frameIndexAt(
  stats: { chunks: ProbeChunk[] },
  us: number,
  t0Us = 0,
): number {
  return chunkIndexAt(stats.chunks, us, t0Us);
}

export function waitUntil(cond: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + ms;
    const timer = setInterval(() => {
      if (cond()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error('timed out'));
      }
    }, 50);
  });
}
