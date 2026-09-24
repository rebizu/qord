/**
 * Recordings replay support (m4-vod-selfhost_20260922). Framework-free:
 * fetch is injected, so node tests script the HTTP surface. Three pieces
 * serve the client UI —
 *
 *  - HttpRangeDataSource: the StreamDataSource the QovStreamingDecoder
 *    consumes, backed by the /recordings/{id} range endpoint (HEAD sizes the
 *    file, Range GETs fetch slices; seeks become byte ranges).
 *  - RecordingListCollector: folds the wire's `RECORDINGS count=N` +
 *    N `RECORDING_ROW` lines into one ordered list.
 *  - clipByteRange: the byte range of a keyframe-aligned clip — start
 *    rewinds to the last keyframe at/before the requested start, the end
 *    chunk containing the requested end is included, the END chunk never is.
 */

/** Chunk metadata the clip math needs (mirrors the decoder's chunk index
 * entries). type uses the qov-types chunk constants (1 = keyframe,
 * 255 = END); kept as literals so @qord/protocol stays dependency-free. */
export interface ClipChunk {
  offset: number;
  size: number;
  timestamp: number;
  type: number;
}

const KEYFRAME_CHUNK = 1;
const END_CHUNK = 255;

/** One recordings-list row (already parsed from a RECORDING_ROW line). */
export interface RecordingRowView {
  rec: number;
  room: string;
  publisher: string;
  startedMs: number;
  endedMs: number;
  sizeBytes: number;
  state: 'recording' | 'completed';
  /** Owning recording session (recording-mixing_20260924); 0 = standalone. */
  sess: number;
}

/** Folds the RECORDINGS listing (a count line followed by row lines) into
 * one array. Rows that slip in before the count are kept. */
export class RecordingListCollector {
  private expected: number | null = null;
  private readonly collected: RecordingRowView[] = [];

  push(event: unknown): void {
    const ev = event as { kind?: string; count?: number } & Partial<RecordingRowView>;
    if (ev.kind === 'recordings' && typeof ev.count === 'number') {
      this.expected = ev.count;
    } else if (ev.kind === 'recordingRow') {
      this.collected.push({
        rec: ev.rec!,
        room: ev.room!,
        publisher: ev.publisher!,
        startedMs: ev.startedMs!,
        endedMs: ev.endedMs!,
        sizeBytes: ev.sizeBytes!,
        state: ev.state!,
        sess: ev.sess ?? 0,
      });
    }
  }

  /** True once the count line arrived and every promised row is present
   * (a listing that never sends rows completes immediately). */
  done(): boolean {
    return this.expected !== null && this.collected.length >= this.expected;
  }

  rows(): RecordingRowView[] {
    return this.collected;
  }
}

/** StreamDataSource backed by an HTTP range endpoint. Matches the shape
 * QovStreamingDecoder expects (getSize/read/isAvailable/getLoadedSize/
 * isComplete) — structural, no import needed. */
export class HttpRangeDataSource {
  private readonly url: string;
  private readonly fetchFn: typeof fetch;
  private size: number | null = null;

  /** Diagnostics from the last init() attempt (HTTP statuses + lengths). */
  lastProbe: {
    headStatus?: number;
    headLen?: string | null;
    probeStatus?: number;
    contentRange?: string | null;
    headError?: string;
    probeError?: string;
  } = {};

  constructor(options: { url: string; fetch?: typeof fetch }) {
    this.url = options.url;
    // Native fetch must keep its receiver: a bare `fetch` reference throws
    // "Illegal invocation" in browsers once stored on a class field.
    this.fetchFn = options.fetch ?? ((...args) => fetch(...args));
  }

  /** Sizes the file via HEAD; some servers/proxies reject HEAD (405), so a
   * `bytes=0-0` GET (parsing the Content-Range total) is the fallback.
   * False when the recording is unreachable either way. */
  async init(): Promise<boolean> {
    try {
      const head = await this.fetchFn(this.url, { method: 'HEAD' });
      const length = head.headers.get('content-length');
      this.lastProbe = { headStatus: head.status, headLen: length };
      if (head.ok && length !== null) {
        this.size = Number(length);
        return true;
      }
    } catch (e) {
      this.lastProbe = { ...this.lastProbe, headError: String(e) };
    }
    try {
      const probe = await this.fetchFn(this.url, { headers: { range: 'bytes=0-0' } });
      const total = /\/(\d+)\s*$/.exec(probe.headers.get('content-range') ?? '')?.[1];
      this.lastProbe = { ...this.lastProbe, probeStatus: probe.status, contentRange: probe.headers.get('content-range') };
      if (probe.ok && total !== undefined) {
        this.size = Number(total);
        return true;
      }
    } catch (e) {
      this.lastProbe = { ...this.lastProbe, probeError: String(e) };
    }
    return false;
  }

  getSize(): number | null {
    return this.size;
  }

  isComplete(): boolean {
    return this.size !== null;
  }

  /** Bytes are fetched on demand, so anything within the known size is
   * available (the decoder's availability probe guards its index walk). */
  isAvailable(offset: number, length: number): boolean {
    return this.size !== null && offset >= 0 && offset + length <= this.size;
  }

  getLoadedSize(): number {
    return this.size ?? 0;
  }

  /** Reads [offset, offset+length) via one Range GET. */
  async read(offset: number, length: number): Promise<Uint8Array> {
    const response = await this.fetchFn(this.url, {
      headers: { range: `bytes=${offset}-${offset + length - 1}` },
    });
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }
}

/** Computes the byte range of a keyframe-aligned clip over the file:
 * start rewinds to the last keyframe chunk at/before startUs (a clip must
 * begin on a decodable frame); the chunk containing endUs is included; the
 * END chunk is never part of a clip. Returns null when no keyframe exists
 * at/before startUs (nothing cuttable) or the range holds no media. */
export function clipByteRange(chunks: ClipChunk[], startUs: number, endUs: number): { from: number; to: number; headerSize: number } | null {
  let startChunk: ClipChunk | null = null;
  let endChunk: ClipChunk | null = null;
  for (const chunk of chunks) {
    if (chunk.type === END_CHUNK) break;
    if (chunk.timestamp <= startUs && chunk.type === KEYFRAME_CHUNK) startChunk = chunk;
    if (chunk.timestamp <= endUs) endChunk = chunk;
  }
  // The window must actually contain media: if the newest chunk at-or-before
  // endUs predates startUs, the range sits past the recorded content.
  if (startChunk === null || endChunk === null || endChunk.timestamp < startUs) return null;
  // The clip file needs the FULL file header (24 or 32 bytes by QOV version)
  // — its end is the first chunk's offset.
  const headerSize = chunks[0]?.offset ?? 0;
  const from = startChunk.offset;
  // ClipChunk.size is the TOTAL chunk size (10-byte header + payload),
  // matching the decoder's chunk index entries.
  const to = endChunk.offset + endChunk.size;
  if (to <= from) return null;
  return { from, to, headerSize };
}

/** One recordings-session row (already parsed from a SESSION_ROW line,
 * recording-mixing_20260924). endedMs 0 while the session is live. */
export interface SessionRowView {
  sess: number;
  room: string;
  startedMs: number;
  endedMs: number;
  recordings: number;
  state: 'recording' | 'completed';
}

/** Folds the SESSIONS listing (SESSIONS count=N + SESSION_ROW rows) into
 * one array — RecordingListCollector precedent. */
export class SessionListCollector {
  private expected: number | null = null;
  private readonly collected: SessionRowView[] = [];

  push(event: unknown): void {
    const ev = event as { kind?: string; count?: number } & Partial<SessionRowView>;
    if (ev.kind === 'sessions' && typeof ev.count === 'number') {
      this.expected = ev.count;
    } else if (ev.kind === 'sessionRow') {
      this.collected.push({
        sess: ev.sess!,
        room: ev.room!,
        startedMs: ev.startedMs!,
        endedMs: ev.endedMs!,
        recordings: ev.recordings!,
        state: ev.state!,
      });
    }
  }

  done(): boolean {
    return this.expected !== null && this.collected.length >= this.expected;
  }

  rows(): SessionRowView[] {
    return this.collected;
  }
}
