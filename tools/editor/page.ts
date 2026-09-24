/**
 * qord clip editor page (clip-editor_20260924 phase 3): full-page
 * non-destructive timeline served at /edit/<id>. The shell (editor.html) is
 * static; this bundle reads the session from localStorage, fetches the EDL
 * from the gated /edits API, opens a WS to the room for the source catalog
 * (RECORDINGS + SESSIONS listings), probes each source with the range
 * decoder, and plays the composition through EditPlaybackClock +
 * EditPlaybackDirector: video lanes composite on the canvas (lane 0
 * full-frame, deeper lanes PiP), audio lanes pre-decode to one AudioBuffer
 * per segment and mix through WebAudio.
 *
 * Build (repo root): npm run build:editor
 */
import {
  HttpRangeDataSource,
  RecordingListCollector,
  SessionListCollector,
  SfuConnection,
  listClips,
} from '@qord/protocol';
import { QovStreamingDecoder, QovEncoder, QoaDecoder } from '@qord/qov';
import {
  crossfadeAlpha,
  fadeAlpha,
  renderPlan,
  audioMixdown,
  QOV_END_MARKER,
  EditPlaybackClock,
  EditPlaybackDirector,
  paintRects,
  timelineDurationUs,
  snapTo,
  snapTargets,
  snapThresholdUs,
  HistoryStack,
  crossfadeAlpha,
  fadeAlpha,
  renderPlan,
  audioMixdown,
  QOV_END_MARKER,
  validateEdl,
  type EditDecisions,
  type EditSegment,
  type EditSourceRef,
  type SegmentPlayer,
  type PaintRect,
} from '@qord/editor';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

const CHUNK_AUDIO = 0x10;
const CHUNK_FLAG_OPUS = 0x01;

function readSession(): string {
  const session = localStorage.getItem('qord.session');
  if (!session) throw new Error('not signed in — open qord and sign in first');
  return session;
}

function status(text: string): void {
  $('status').textContent = text;
}

// ---------------------------------------------------------------------------
// Source probing + decode

interface AudioTrack {
  samples: Float32Array;
  rate: number;
}

/** Decodes recorded audio chunks (Opus passthrough or native QOA) into one
 * mono PCM buffer — the receiver's codec branch, offline. */
async function decodeAudioChunks(
  chunks: Array<{ flags: number; payload: Uint8Array }>,
): Promise<AudioTrack | null> {
  const pieces: Array<{ samples: Float32Array; rate: number }> = [];
  let opus: AudioDecoder | null = null;
  const opusOut: Float32Array[] = [];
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
        opus.decode(new EncodedAudioChunk({
          format: 'opus',
          timestamp: 0,
          data: payload,
        }));
      } else {
        const frame = new QoaDecoder().decodeFrame(payload);
        if (frame) pieces.push({ samples: frame.samples, rate: frame.header.samplerate });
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

function concatFloat32(parts: Float32Array[]): Float32Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const all = new Float32Array(total);
  let off = 0;
  for (const part of parts) {
    all.set(part, off);
    off += part.length;
  }
  return all;
}

/** One probed source file: the header decides the lane kind (the audio
 * sender writes channels/rate; video headers carry none), the index carries
 * chunk timestamps, and audio files pre-decode to PCM. Decoders are shared
 * per source — decodeFrame(index) is position-free. */
class SourceMedia {
  readonly decoder: QovStreamingDecoder;
  private readonly source: HttpRangeDataSource;
  /** The member-gated URL (token included) — the range source's HEAD/GET
   * and the raw chunk reads all go through it. */
  private readonly url: string;
  mediaKind: 'video' | 'audio' = 'video';
  durationUs = 0;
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
    media.durationUs = Math.round(stats?.duration ?? 0);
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

// ---------------------------------------------------------------------------
// Segment players

/** Video: decodes toward the mapped source position, paints the latest frame
 * (in-flight guard — a slow decode never paints out of order). */
class SegmentVideoPlayer implements SegmentPlayer {
  readonly segment: EditSegment;
  private readonly media: SourceMedia;
  private readonly offscreen: OffscreenCanvas;
  private readonly octx: OffscreenCanvasRenderingContext2D;
  private mediaUs: number;
  private decoding = false;
  private latest: ImageData | null = null;

  constructor(segment: EditSegment, media: SourceMedia) {
    this.segment = segment;
    this.media = media;
    this.mediaUs = segment.fromUs;
    const header = media.decoder.getHeader();
    const w = header?.width ?? 160;
    const h = header?.height ?? 120;
    this.offscreen = new OffscreenCanvas(w, h);
    this.octx = this.offscreen.getContext('2d') as OffscreenCanvasRenderingContext2D;
  }

  seek(us: number): void {
    this.mediaUs = us;
    void this.decodeTo(us);
  }

  private frameIndexAt(us: number): number {
    const stats = this.media.decoder.getFileStats();
    if (!stats) return 0;
    let lo = 0;
    let hi = stats.chunks.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (stats.chunks[mid]!.timestamp <= us) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  private async decodeTo(us: number): Promise<void> {
    if (this.decoding) return;
    this.decoding = true;
    try {
      const target = this.frameIndexAt(us);
      const frame = await this.media.decoder.decodeFrame(target);
      if (frame) {
        const w = this.offscreen.width;
        const h = this.offscreen.height;
        this.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), w, h), 0, 0);
        this.latest = this.octx.getImageData(0, 0, w, h);
      }
    } finally {
      this.decoding = false;
    }
  }

  paint(ctx: CanvasRenderingContext2D, rect: PaintRect, alpha = 1): void {
    if (!this.latest) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      this.offscreen as unknown as CanvasImageSource,
      rect.x, rect.y, rect.width, rect.height,
    );
    ctx.globalAlpha = 1;
  }

  dispose(): void {}
}

/** Audio: builds one AudioBuffer for the trim at activation and schedules it;
 * seek = restart the buffer at the mapped offset. */
class SegmentAudioPlayer implements SegmentPlayer {
  readonly segment: EditSegment;
  private readonly track: AudioTrack;
  private readonly ctx: AudioContext;
  private readonly destination: AudioNode;
  private source: AudioBufferSourceNode | null = null;
  private startedAtCtxTime: number | null = null;

  constructor(segment: EditSegment, track: AudioTrack, ctx: AudioContext, destination: AudioNode) {
    this.segment = segment;
    this.track = track;
    this.ctx = ctx;
    this.destination = destination;
  }

  /** The trimmed PCM slice for this segment (samples are contiguous from 0). */
  private slice(): { buffer: AudioBuffer; trimFromUs: number } {
    const rate = this.track.rate;
    const from = Math.floor((this.segment.fromUs / 1e6) * rate);
    const to = Math.min(Math.floor((this.segment.toUs / 1e6) * rate), this.track.samples.length);
    const buffer = this.ctx.createBuffer(1, Math.max(1, to - from), rate);
    buffer.copyToChannel(this.track.samples.subarray(from, to), 0);
    return { buffer, trimFromUs: from };
  }

  seek(us: number): void {
    this.stopSource();
    const { buffer, trimFromUs } = this.slice();
    const offsetSec = Math.max(0, (us - this.segment.fromUs) / 1e6);
    if (offsetSec * this.track.rate >= buffer.length) return; // past the trim

    // Gain envelope: fades relative to the trim, crossfade ramp relative to
    // the segment's timeline start (both in µs).
    const seg = this.segment;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    const t0 = this.ctx.currentTime + 0.03;
    const endSec = buffer.duration;
    const at = (us: number) => t0 + us / 1e6;
    const g = gain.gain;
    const fadeIn = seg.fadeInUs ?? 0;
    const fadeOut = seg.fadeOutUs ?? 0;
    const xfade = seg.transition?.kind === 'crossfade' ? seg.transition.us : 0;
    let startLevel = 1;
    if (fadeIn > 0 || xfade > 0) startLevel = 0;
    g.setValueAtTime(startLevel, t0);
    if (fadeIn > 0) g.linearRampToValueAtTime(1, at(fadeIn));
    if (xfade > 0) g.linearRampToValueAtTime(1, at(xfade));
    if (fadeOut > 0) {
      g.setValueAtTime(1, Math.max(t0, at(endSec * 1e6 - fadeOut)));
      g.linearRampToValueAtTime(0, at(endSec * 1e6));
    }
    source.connect(gain);
    gain.connect(this.destination);
    source.start(t0, offsetSec);
    this.source = source;
    this.startedAtCtxTime = t0;
  }

  paint(): void {}

  private stopSource(): void {
    if (this.source) {
      try { this.source.stop(); } catch { /* already stopped */ }
      this.source.disconnect();
      this.source = null;
    }
  }

  dispose(): void {
    this.stopSource();
  }
}

// ---------------------------------------------------------------------------
// Page wiring

interface CatalogSource {
  source: EditSourceRef;
  label: string;
  media: SourceMedia;
  mediaKind: 'video' | 'audio';
  durationUs: number;
}

async function main(): Promise<void> {
  const token = readSession();
  const editId = Number(window.location.pathname.split('/')[2]);
  if (!Number.isInteger(editId)) throw new Error('bad edit id');

  const response = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`);
  if (!response.ok) throw new Error(`edit load failed: HTTP ${response.status}`);
  const edit = (await response.json()) as { id: number; room: string; title: string; edl: string };
  const edl: EditDecisions = JSON.parse(edit.edl);
  $('edit-title').textContent = `${edit.title} · ${edit.room}`;

  // WS: source catalog for the room (listings are WS verbs).
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const connection = new SfuConnection({ url: `${proto}://${location.host}/ws`, room: edit.room, name: '', token });
  await connection.connect();
  const recordings = new RecordingListCollector();
  const sessions = new SessionListCollector();
  connection.events.add((ev) => { recordings.push(ev); sessions.push(ev); });
  connection.send(`RECORDINGS room=${encodeURIComponent(edit.room)}`);
  connection.send(`SESSIONS room=${encodeURIComponent(edit.room)}`);
  await waitUntil(() => recordings.done() && sessions.done(), 5000);

  history = new HistoryStack(JSON.stringify(edl));
  syncHistoryButtons();

  // Timeline state. Seeded trims (the panel's per-row "edit" writes a 10-min
  // upper bound) auto-heal to the probed source duration.
  const catalog: CatalogSource[] = [];
  const clampToProbed = (): void => {
    const durations = durationsOf(catalog);
    for (const seg of edl.segments) {
      const key = seg.source.kind === 'recording'
        ? `recording:${seg.source.id}`
        : `clip:${seg.source.kind === 'clip' ? seg.source.shareId : ''}`;
      const duration = durations[key];
      if (duration !== undefined && seg.toUs > duration) seg.toUs = Math.max(1, duration);
    }
    const problems = validateEdl(edl, durations);
    if (problems.length > 0) status(`EDL warnings: ${problems.join('; ')}`);
  };
  clampToProbed();

  const clock = new EditPlaybackClock(edl);
  const stage = $('stage') as HTMLCanvasElement;
  const ctx = stage.getContext('2d')!;
  const audioCtx = new AudioContext({ sampleRate: 48000 });
  const audioBus = audioCtx.createGain();
  audioBus.connect(audioCtx.destination);

  const director = new EditPlaybackDirector(edl, (segment) => {
    const catalogSource = catalog.find((c) => sameSource(c.source, segment.source));
    if (!catalogSource) return null;
    if (segment.lane.kind === 'audio') {
      if (!catalogSource.media.audio) return null;
      return new SegmentAudioPlayer(segment, catalogSource.media.audio, audioCtx, audioBus);
    }
    return new SegmentVideoPlayer(segment, catalogSource.media);
  });

  // Transport + timeline render BEFORE probing so the page is immediately
  // usable; sources and the refreshed timeline land when probes finish.
  renderTimeline(edl, catalog, clock, director, ctx, audioCtx);
  wireTransport();
  wireSave(edl, token, editId);

  status('probing sources…');
  for (const row of recordings.rows()) {
    if (row.state !== 'completed') continue;
    try {
      const media = await SourceMedia.open(`/recordings/${row.rec}`, token);
      catalog.push({
        source: { kind: 'recording', id: row.rec },
        label: `${row.publisher} · rec ${row.rec}`,
        media,
        mediaKind: media.mediaKind,
        durationUs: media.durationUs,
      });
    } catch {
      status(`skipped rec ${row.rec} (probe failed)`);
    }
  }
  // Clips ride along as sources (spec debt: sources = everything). Decode
  // goes through the sessionless /clips/<share>/bytes endpoint.
  for (const row of recordings.rows()) {
    if (row.state !== 'completed') continue;
    const listed = await listClips({ baseUrl: '', recordingId: row.rec, token });
    if (!listed.ok) continue;
    for (const clip of listed.clips) {
      try {
        const media = await SourceMedia.open(`/clips/${clip.shareId}/bytes`, token);
        catalog.push({
          source: { kind: 'clip', shareId: clip.shareId },
          label: `clip · ${clip.uploader ?? 'unknown'}`,
          media,
          mediaKind: media.mediaKind,
          durationUs: media.durationUs,
        });
      } catch {
        status(`skipped clip ${clip.shareId} (probe failed)`);
      }
    }
  }
  renderSources(catalog);
  clampToProbed();
  rebuildPlayback(true);
  status(catalog.length === 0 ? 'no completed sources in this room yet' : 'ready');
}

function durationsOf(catalog: CatalogSource[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const entry of catalog) {
    map[entry.source.kind === 'recording' ? `recording:${entry.source.id}` : `clip:${entry.source.shareId}`] =
      entry.durationUs;
  }
  return map;
}

function sameSource(a: EditSourceRef, b: EditSourceRef): boolean {
  return a.kind === b.kind && a.kind === 'recording' && b.kind === 'recording'
    ? a.id === b.id
    : a.kind === 'clip' && b.kind === 'clip' && a.shareId === b.shareId;
}

function renderSources(catalog: CatalogSource[]): void {
  const list = $('source-list');
  list.textContent = '';
  if (catalog.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'no completed sources yet';
    list.appendChild(li);
    return;
  }
  for (const entry of catalog) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = entry.label;
    const meta = document.createElement('span');
    meta.className = 'meta';
    const chip = document.createElement('span');
    chip.className = `chip${entry.mediaKind === 'audio' ? ' audio' : ''}`;
    chip.textContent = entry.mediaKind;
    const dur = document.createElement('span');
    dur.textContent = `${(entry.durationUs / 1e6).toFixed(1)} s`;
    meta.append(chip, dur);
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = 'click to add to the timeline';
    li.append(name, meta, hint);
    const add = (): void => window.dispatchEvent(new CustomEvent('editor-add-source', { detail: entry }));
    li.onclick = add;
    li.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') add(); };
    list.appendChild(li);
  }
}

let editorEdl: EditDecisions | null = null;
let editorCatalog: CatalogSource[] = [];
let editorClock: EditPlaybackClock | null = null;
let editorDirector: EditPlaybackDirector | null = null;
let editorCtx: CanvasRenderingContext2D | null = null;
let editorAudio: AudioContext | null = null;
let rafId: ReturnType<typeof setInterval> | null = null;

function renderTimeline(
  edl: EditDecisions,
  catalog: CatalogSource[],
  clock: EditPlaybackClock,
  director: EditPlaybackDirector,
  ctx: CanvasRenderingContext2D,
  audioCtx: AudioContext,
): void {
  editorEdl = edl;
  editorCatalog = catalog;
  editorClock = clock;
  editorDirector = director;
  editorCtx = ctx;
  editorAudio = audioCtx;

  const timeline = $('timeline');
  timeline.textContent = '';
  const duration = Math.max(1, clock.duration);
  $('dock-dur').textContent = `${(clock.duration / 1e6).toFixed(1)} s`;

  // Zoomable inner track area: blocks/playhead position in % of the INNER
  // width, so zoom simply scales the stage (with px-accurate math below).
  const inner = document.createElement('div');
  inner.id = 'tracks-inner';
  inner.style.position = 'relative';
  inner.style.height = '100%';
  inner.style.width = `${ZOOMS[zoomIndex] * 100}%`;
  timeline.appendChild(inner);
  tracksInner = inner;

  // Time ruler: ticks spaced ≈60 px apart at the current zoom scale.
  const ruler = document.createElement('div');
  ruler.className = 'ruler';
  const pxTotal = timeline.clientWidth * ZOOMS[zoomIndex];
  const steps = [500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 30_000_000, 60_000_000];
  const tickStepUs = steps.find((step) => (step / duration) * pxTotal >= 60)
    ?? steps[steps.length - 1]!;
  for (let t = 0; t <= clock.duration; t += tickStepUs) {
    const tick = document.createElement('div');
    tick.className = `tick${t % (tickStepUs * 5) === 0 ? ' major' : ''}`;
    tick.style.left = `${(t / duration) * 100}%`;
    const label = document.createElement('span');
    label.textContent = t % 60_000_000 === 0 ? `${Math.round(t / 6e7)}m`
      : `${(t / 1e6).toFixed(t % 1_000_000 === 0 ? 0 : 1)}s`;
    tick.appendChild(label);
    ruler.appendChild(tick);
  }
  inner.appendChild(ruler);
  const laneDefs: Array<{ kind: 'video' | 'audio'; index: number }> = [];
  for (let i = edl.lanes.video - 1; i >= 0; i--) laneDefs.push({ kind: 'video', index: i });
  for (let i = 0; i < edl.lanes.audio; i++) laneDefs.push({ kind: 'audio', index: i });

  for (const lane of laneDefs) {
    const row = document.createElement('div');
    row.className = 'lane';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = `${lane.kind} ${lane.index}`;
    row.appendChild(label);
    for (const seg of edl.segments) {
      if (seg.lane.kind !== lane.kind || seg.lane.index !== lane.index) continue;
      row.appendChild(segmentBlock(seg, edl, clock, duration, inner));
    }
    inner.appendChild(row);
  }
  const playhead = document.createElement('div');
  playhead.className = 'playhead';
  playhead.id = 'playhead';
  inner.appendChild(playhead);
}

let selectedSegment: EditSegment | null = null;
let snapEnabled = true;
let history: HistoryStack | null = null;
let tracksInner: HTMLElement | null = null;
const ZOOMS = [1, 2, 4, 8, 16];
let zoomIndex = 0;

/** Snapshot the current EDL after a completed mutation. */
function commitHistory(): void {
  if (history && editorEdl) history.commit(JSON.stringify(editorEdl));
  syncHistoryButtons();
}

function undo(): void {
  if (!history || !editorEdl) return;
  const prev = history.undo();
  if (prev === null) return;
  editorEdl = JSON.parse(prev);
  selectedSegment = null;
  rebuildPlayback(true);
  syncHistoryButtons();
}

function redo(): void {
  if (!history || !editorEdl) return;
  const next = history.redo();
  if (next === null) return;
  editorEdl = JSON.parse(next);
  selectedSegment = null;
  rebuildPlayback(true);
  syncHistoryButtons();
}

function syncHistoryButtons(): void {
  const undoBtn = document.getElementById('btn-undo') as HTMLButtonElement | null;
  const redoBtn = document.getElementById('btn-redo') as HTMLButtonElement | null;
  if (undoBtn) undoBtn.disabled = !history?.canUndo;
  if (redoBtn) redoBtn.disabled = !history?.canRedo;
}

function setZoom(index: number): void {
  const next = Math.max(0, Math.min(index, ZOOMS.length - 1));
  if (next === zoomIndex) return;
  zoomIndex = next;
  if (editorEdl && editorClock && editorDirector && editorCtx && editorAudio) {
    renderTimeline(editorEdl, editorCatalog ?? [], editorClock, editorDirector, editorCtx, editorAudio);
  }
}

/** Snap with the magnet toggle applied (raw passthrough when off). */
function magnet(rawUs: number, targets: number[], thresholdUs: number): number {
  return snapEnabled ? snapTo(rawUs, targets, thresholdUs) : rawUs;
}

function segmentBlock(
  seg: EditSegment,
  edl: EditDecisions,
  clock: EditPlaybackClock,
  duration: number,
  timeline: HTMLElement,
): HTMLElement {
  const block = document.createElement('div');
  block.className = `block${seg.lane.kind === 'audio' ? ' audio' : ''}${seg === selectedSegment ? ' selected' : ''}`;
  const label = seg.source.kind === 'recording' ? `rec ${seg.source.id}` : `clip ${seg.source.shareId}`;
  block.textContent = label;
  const position = (): void => {
    block.style.left = `${(seg.startUs / duration) * 100}%`;
    block.style.width = `${((seg.toUs - seg.fromUs) / duration) * 100}%`;
  };
  position();

  // Click selects (the editing target for split/remove); the × chip removes.
  block.onclick = (): void => {
    selectedSegment = seg;
    for (const b of document.querySelectorAll('.block')) b.classList.remove('selected');
    block.classList.add('selected');
    syncToolButtons(clock);
  };
  const remove = document.createElement('button');
  remove.className = 'remove';
  remove.textContent = '×';
  remove.title = 'remove segment';
  remove.onpointerdown = (ev) => ev.stopPropagation();
  remove.onclick = (ev) => {
    ev.stopPropagation();
    const index = edl.segments.indexOf(seg);
    if (index >= 0) edl.segments.splice(index, 1);
    if (selectedSegment === seg) selectedSegment = null;
    rebuildPlayback(true);
    commitHistory();
  };
  block.appendChild(remove);

  const apply = (): void => {
    seg.startUs = Math.max(0, seg.startUs);
    position();
  };
  block.onpointerdown = (ev) => {
    ev.preventDefault();
    const handle = ev.target as HTMLElement;
    const mode = handle.classList.contains('left') ? 'left'
      : handle.classList.contains('right') ? 'right' : 'move';
    const startX = ev.clientX;
    const before = { startUs: seg.startUs, fromUs: seg.fromUs, toUs: seg.toUs };
    const pxPerUs = (tracksInner?.clientWidth ?? timeline.clientWidth) / duration;
    const thresholdUs = snapEnabled ? snapThresholdUs(12, pxPerUs) : 0;
    const targets = snapTargets(edl.segments, seg, timelineDurationUs(edl), editorClock ? editorClock.position : 0);
    const sourceDur = () => durationsOf(editorCatalog ?? [])[seg.source.kind === 'recording'
      ? `recording:${seg.source.id}` : `clip:${(seg.source as { shareId: string }).shareId}`];
    const move = (e: PointerEvent): void => {
      const deltaUs = Math.round((e.clientX - startX) / pxPerUs);
      if (mode === 'move') {
        seg.startUs = Math.max(0, magnet(before.startUs + deltaUs, targets, thresholdUs));
      } else if (mode === 'left') {
        const next = Math.max(0, magnet(before.fromUs + deltaUs, targets, thresholdUs));
        seg.startUs = Math.max(0, before.startUs + (next - before.fromUs));
        seg.fromUs = Math.min(next, seg.toUs - 1);
      } else {
        seg.toUs = Math.min(
          Math.max(magnet(before.toUs + deltaUs, targets, thresholdUs), seg.fromUs + 1),
          sourceDur() ?? before.toUs + deltaUs);
      }
      apply();
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      rebuildPlayback(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const leftHandle = document.createElement('span');
  leftHandle.className = 'handle left';
  const rightHandle = document.createElement('span');
  rightHandle.className = 'handle right';
  block.appendChild(leftHandle);
  block.appendChild(rightHandle);
  return block;
}

/** Adds a picked source to its lane at the playhead (one segment per lane —
 * overlaps are a validation error, so the first free lane wins). */
window.addEventListener('editor-add-source', (ev) => {
  const entry = (ev as CustomEvent<CatalogSource>).detail;
  if (!editorEdl || !editorClock) return;
  const laneKind = entry.mediaKind;
  const used = new Set(
    editorEdl.segments.filter((s) => s.lane.kind === laneKind).map((s) => s.lane.index),
  );
  let index = 0;
  while (used.has(index)) index++;
  if (index >= editorEdl.lanes[laneKind]) editorEdl.lanes[laneKind] = index + 1;
  const len = Math.min(entry.durationUs, 5_000_000);
  editorEdl.segments.push({
    lane: { kind: laneKind, index },
    source: entry.source,
    fromUs: 0,
    toUs: len,
    startUs: editorClock.position,
  });
  rebuildPlayback(true);
  commitHistory();
});

function rebuildPlayback(redrawOnly = false): void {
  if (!editorEdl || !editorCatalog || !editorCtx || !editorAudio || !editorClock) return;
  const wasPlaying = editorClock.playing;
  const position = editorClock.position;
  editorDirector?.dispose();
  const director = new EditPlaybackDirector(editorEdl, (segment) => {
    const catalogSource = editorCatalog!.find((c) => sameSource(c.source, segment.source));
    if (!catalogSource) return null;
    if (segment.lane.kind === 'audio') {
      if (!catalogSource.media.audio) return null;
      return new SegmentAudioPlayer(segment, catalogSource.media.audio, editorAudio!, editorAudio!.destination);
    }
    return new SegmentVideoPlayer(segment, catalogSource.media);
  });
  editorDirector = director;
  const clock = new EditPlaybackClock(editorEdl);
  clock.seek(Math.min(position, clock.duration));
  if (wasPlaying && !redrawOnly) clock.play();
  editorClock = clock;
  renderTimeline(editorEdl, editorCatalog, clock, director, editorCtx, editorAudio);
}

/** Enables split/remove only when the selection exists (split also needs
 * the playhead strictly inside the selected segment's timeline span). */
function syncToolButtons(clock: EditPlaybackClock | null): void {
  const split = document.getElementById('btn-split') as HTMLButtonElement | null;
  const remove = document.getElementById('btn-delete') as HTMLButtonElement | null;
  if (!split || !remove) return;
  const sel = selectedSegment;
  let splittable = false;
  if (sel && clock) {
    const endUs = sel.startUs + (sel.toUs - sel.fromUs);
    splittable = clock.position > sel.startUs + 1000 && clock.position < endUs - 1000;
  }
  split.disabled = !splittable;
  remove.disabled = !sel;
}

/** Razor: replaces the selected segment with two segments cut at the
 * playhead (source position maps 1:1 through the trim). */
function splitSelected(): void {
  if (!editorEdl || !editorClock || !selectedSegment) return;
  const seg = selectedSegment;
  const cutUs = editorClock.position;
  const endUs = seg.startUs + (seg.toUs - seg.fromUs);
  if (cutUs <= seg.startUs + 1000 || cutUs >= endUs - 1000) return;
  const cutSourceUs = seg.fromUs + Math.round(cutUs - seg.startUs);
  const index = editorEdl.segments.indexOf(seg);
  const head = { ...seg, toUs: cutSourceUs };
  const tail = { ...seg, fromUs: cutSourceUs, startUs: cutUs };
  editorEdl.segments.splice(index, 1, head, tail);
  selectedSegment = null;
  rebuildPlayback(true);
  commitHistory();
}

function deleteSelected(): void {
  if (!editorEdl || !selectedSegment) return;
  const index = editorEdl.segments.indexOf(selectedSegment);
  if (index >= 0) editorEdl.segments.splice(index, 1);
  selectedSegment = null;
  rebuildPlayback(true);
  commitHistory();
}

function wireTransport(): void {
  // Timer-driven, NOT rAF: background tabs suspend rAF and the playhead
  // (and audio/video scheduling) would silently freeze — the same lesson
  // as the M2 sender loops.
  const frame = (): void => {
    if (editorClock && editorDirector && editorCtx && editorEdl) {
      const us = editorClock.tick(performance.now());
      const rects = paintRects(editorEdl, 640, 360);
      for (const player of editorDirector.tick(us)) {
        const laneIndex = player.segment.lane.kind === 'video' ? player.segment.lane.index : -1;
        if (laneIndex >= 0 && rects[laneIndex]) {
          player.paint(editorCtx, rects[laneIndex]!, fadeAlpha(player.segment, us) * crossfadeAlpha(player.segment, us));
        }
      }
      $('pos').textContent = `${(us / 1e6).toFixed(1)} / ${(editorClock.duration / 1e6).toFixed(1)} s`;
      const playhead = document.getElementById('playhead');
      if (playhead) {
        playhead.style.left = `${(us / Math.max(1, editorClock.duration)) * 100}%`;
      }
      const splitBtn = document.getElementById('btn-split') as HTMLButtonElement | null;
      if (splitBtn && selectedSegment) {
        const endUs = selectedSegment.startUs + (selectedSegment.toUs - selectedSegment.fromUs);
        splitBtn.disabled = !(us > selectedSegment.startUs + 1000 && us < endUs - 1000);
      }
    }
  };
  if (rafId !== null) clearInterval(rafId);
  rafId = setInterval(frame, 33);

  $('btn-play').onclick = () => { void editorAudio?.resume(); editorClock?.play(); };
  $('btn-stop').onclick = () => { editorClock?.pause(); editorClock?.seek(editorClock.position); };
  $('btn-split').onclick = () => splitSelected();
  $('btn-delete').onclick = () => deleteSelected();
  const snapBtn = $('btn-snap');
  snapBtn.onclick = () => {
    snapEnabled = !snapEnabled;
    snapBtn.classList.toggle('active', snapEnabled);
  };
  syncToolButtons(editorClock);

  // Scrub: pointer on the ruler/empty timeline seeks (blocks keep their own
  // drag handlers).
  const timelineEl = $('timeline');
  const scrubTo = (ev: PointerEvent): void => {
    if (!editorClock || !tracksInner) return;
    const rect = tracksInner.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    editorClock.seek(Math.round(frac * editorClock.duration));
  };
  timelineEl.onpointerdown = (ev) => {
    if ((ev.target as HTMLElement).closest('.block')) return;
    ev.preventDefault();
    try { timelineEl.setPointerCapture(ev.pointerId); } catch { /* synthetic/lost pointer */ }
    scrubTo(ev);
    const move = (e: PointerEvent): void => scrubTo(e);
    const up = () => {
      timelineEl.removeEventListener('pointermove', move);
      timelineEl.removeEventListener('pointerup', up);
    };
    timelineEl.addEventListener('pointermove', move);
    timelineEl.addEventListener('pointerup', up);
  };

  // Keyboard shortcuts (ignored while typing in inputs).
  window.addEventListener('keydown', (ev) => {
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (!editorClock) return;
    switch (ev.key) {
      case ' ':
        ev.preventDefault();
        if (editorClock.playing) editorClock.pause(); else editorClock.play();
        break;
      case 's': case 'S': splitSelected(); break;
      case 'Delete': case 'Backspace': deleteSelected(); break;
      case 'ArrowLeft': ev.preventDefault(); editorClock.seek(editorClock.position - 33_000); break;
      case 'ArrowRight': ev.preventDefault(); editorClock.seek(editorClock.position + 33_000); break;
      case 'Home': editorClock.seek(0); break;
      case 'z': case 'Z':
        if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
        break;
      case 'y': case 'Y':
        if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); redo(); }
        break;
    }
  });


  // Inspector: bind the selected segment's fade/crossfade fields (ms).
  const insIn = document.getElementById('ins-fadein') as HTMLInputElement | null;
  const insOut = document.getElementById('ins-fadeout') as HTMLInputElement | null;
  const insX = document.getElementById('ins-xfade') as HTMLInputElement | null;
  const populate = (): void => {
    const sel = selectedSegment;
    const set = (el: HTMLInputElement | null, us: number | undefined) => {
      if (el) el.value = us === undefined ? '' : String(Math.round(us / 1000));
    };
    set(insIn, sel?.fadeInUs);
    set(insOut, sel?.fadeOutUs);
    set(insX, sel?.transition?.us);
  };
  const bind = (el: HTMLInputElement | null, apply: (us: number) => void): void => {
    if (!el) return;
    el.addEventListener('change', () => {
      if (!selectedSegment) { el.value = ''; return; }
      const ms = Number(el.value);
      if (!Number.isFinite(ms) || ms <= 0) { apply(0); } else { apply(Math.round(ms * 1000)); }
      rebuildPlayback(true);
      commitHistory();
    });
  };
  bind(insIn, (us) => { if (selectedSegment) selectedSegment.fadeInUs = us || undefined; });
  bind(insOut, (us) => { if (selectedSegment) selectedSegment.fadeOutUs = us || undefined; });
  bind(insX, (us) => {
    if (!selectedSegment) return;
    selectedSegment.transition = us > 0 ? { kind: 'crossfade', us } : undefined;
  });
  const inspectorTick = setInterval(populate, 250);

  $('btn-undo').onclick = () => undo();
  $('btn-redo').onclick = () => redo();
  $('btn-zoom-in').onclick = () => setZoom(zoomIndex + 1);
  $('btn-zoom-out').onclick = () => setZoom(zoomIndex - 1);
  $('btn-zoom-fit').onclick = () => setZoom(0);
  syncHistoryButtons();
  $('btn-export').onclick = () => void runExport();
}

function wireSave(edl: EditDecisions, token: string, editId: number): void {
  $('btn-save').onclick = async () => {
    status('saving…');
    try {
      const res = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(edl),
      });
      status(res.ok ? 'saved' : `save failed: HTTP ${res.status}`);
    } catch (e) {
      status(`save failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

/** Export render (editor-export_20260924 phase 2): offline pass over the
 * render plan — composite every frame on an offscreen canvas and encode
 * through QovEncoder (video), mix the pre-decoded audio PCM and encode QOA
 * (audio) — then download header + chunks + END as one .qov. */
async function runExport(): Promise<void> {
  if (!editorEdl || !editorCatalog) return;
  const btn = document.getElementById('btn-export') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  const fps = 30;
  const width = 640;
  const height = 360;
  try {
    const plan = renderPlan(editorEdl, fps);
    const mediaOf = (source: EditSourceRef): SourceMedia | null => {
      const entry = editorCatalog!.find((c) => sameSource(c.source, source));
      return entry ? entry.media : null;
    };

    // Per-source frame decode state (sources decode forward monotonically).
    const decodeCache = new Map<string, {
      off: OffscreenCanvas;
      octx: OffscreenCanvasRenderingContext2D;
      media: SourceMedia;
      decodedIndex: number;
    }>();
    const layer = async (source: EditSourceRef, sourceUs: number): Promise<boolean> => {
      const media = mediaOf(source);
      if (!media) return false;
      let cache = decodeCache.get(sourceKeyOf(source));
      if (!cache) {
        const header = media.decoder.getHeader();
        const off = new OffscreenCanvas(header?.width ?? 160, header?.height ?? 120);
        cache = {
          off,
          octx: off.getContext('2d') as OffscreenCanvasRenderingContext2D,
          media,
          decodedIndex: -1,
        };
        decodeCache.set(sourceKeyOf(source), cache);
      }
      const stats = media.decoder.getFileStats();
      if (!stats) return false;
      // Binary search the chunk whose timestamp is the newest ≤ sourceUs.
      let lo = 0;
      let hi = stats.chunks.length - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (stats.chunks[mid]!.timestamp <= sourceUs) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (cache.decodedIndex === best) return true;
      const frame = await media.decoder.decodeFrame(best);
      if (!frame) return false;
      cache.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), cache.off.width, cache.off.height), 0, 0);
      cache.decodedIndex = best;
      return true;
    };

    const rects = paintRects(editorEdl, width, height);
    const comp = new OffscreenCanvas(width, height);
    const cctx = comp.getContext('2d') as OffscreenCanvasRenderingContext2D;
    // compressionEnabled must be TRUE: encodePFrame silently emits nothing
    // from a compression-less encoder (m4 publisher configuration).
    const enc = new QovEncoder(width, height, fps, 1, 0x04, 0x10, true, 60, undefined, 1, 48_000, false, false);
    enc.writeHeader();
    const header = enc.headerBytes();
    const chunks: Uint8Array[] = [];
    enc.onChunk = (chunk) => chunks.push(chunk.slice());

    for (let i = 0; i < plan.length; i++) {
      const frame = plan[i]!;
      cctx.fillStyle = '#000';
      cctx.fillRect(0, 0, width, height);
      for (const layerDef of frame.layers) {
        if (await layer(layerDef.segment.source, layerDef.sourceUs)) {
          const cache = decodeCache.get(sourceKeyOf(layerDef.segment.source))!;
          const rect = rects[layerDef.segment.lane.index]!;
          cctx.globalAlpha = layerDef.alpha;
          cctx.drawImage(cache.off as unknown as CanvasImageSource, rect.x, rect.y, rect.width, rect.height);
          cctx.globalAlpha = 1;
        }
      }
      const pixels = cctx.getImageData(0, 0, width, height).data;
      const px = new Uint8ClampedArray(pixels);
      if (i % 30 === 0) enc.encodeKeyframe(px, frame.us);
      else enc.encodePFrame(px, frame.us);
      if (i % 15 === 0) {
        status(`rendering ${i}/${plan.length} frames…`);
        await new Promise((r) => setTimeout(r, 0)); // yield so the UI breathes
      }
    }

    // Audio mixdown: place every audio segment's PCM on one 48 kHz timeline
    // with its fade/crossfade envelope, then encode QOA windows.
    const rate = 48_000;
    const durationUs = editorEdl.segments.reduce(
      (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)), 0);
    const totalSamples = Math.ceil((durationUs / 1e6) * rate);
    if (totalSamples > 0) {
      const mix = new Float32Array(totalSamples);
      for (const seg of editorEdl.segments) {
        if (seg.lane.kind !== 'audio') continue;
        const media = mediaOf(seg.source);
        if (!media?.audio) continue;
        const src = media.audio;
        for (let out = Math.round((seg.startUs / 1e6) * rate);
          out < Math.round(((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6) * rate); out++) {
          const us = seg.startUs + ((out - Math.round((seg.startUs / 1e6) * rate)) / rate) * 1e6;
          const srcRel = (us - seg.startUs + seg.fromUs) / 1e6 * src.rate;
          const idx = Math.floor(srcRel);
          if (idx < 0 || idx + 1 >= src.samples.length) continue;
          const frac = srcRel - idx;
          const sample = src.samples[idx]! * (1 - frac) + src.samples[idx + 1]! * frac;
          if (out >= 0 && out < mix.length) {
            mix[out] += sample * fadeAlpha(seg, us) * crossfadeAlpha(seg, us);
          }
        }
      }
      const windowSamples = 8192;
      for (let off = 0; off < mix.length; off += windowSamples) {
        enc.encodeAudio(mix.subarray(off, Math.min(off + windowSamples, mix.length)), Math.round((off / rate) * 1e6));
      }
    }

    // Assemble header + chunks + END and download.
    const total = header.length + chunks.reduce((n, c) => n + c.length, 0) + QOV_END_MARKER.length;
    const file = new Uint8Array(total);
    file.set(header, 0);
    let at = header.length;
    for (const chunk of chunks) {
      file.set(chunk, at);
      at += chunk.length;
    }
    file.set(QOV_END_MARKER, at);
    const blob = new Blob([file], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `edit-${editIdVal()}.qov`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    status(`exported ${(total / 1024).toFixed(0)} kB (${plan.length} frames)`);
  } catch (e) {
    status(`export failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function editIdVal(): number {
  return Number(window.location.pathname.split('/')[2]);
}

function sourceKeyOf(source: EditSourceRef): string {
  return source.kind === 'recording' ? `recording:${source.id}` : `clip:${source.shareId}`;
}

function waitUntil(cond: () => boolean, ms: number): Promise<void> {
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

// Dev/debug hook (voiceSession precedent): lets a console or driver drive
// the editor deterministically without synthetic pointer gymnastics.
(window as unknown as { __qordEditor?: unknown }).__qordEditor = {
  get edl() { return editorEdl; },
  get clock() { return editorClock; },
  get snapEnabled() { return snapEnabled; },
  get selected() { return selectedSegment; },
  QovStreamingDecoder,
  select(seg: EditSegment | null): void {
    selectedSegment = seg;
    syncToolButtons(editorClock);
  },
};

main().catch((e: unknown) => {
  const box = document.createElement('div');
  box.className = 'error';
  box.textContent = `editor failed: ${e instanceof Error ? e.message : String(e)}`;
  document.body.appendChild(box);
});
