/**
 * Editor timeline (editor-polish_20260925 phase 1, extracted from page.ts):
 * ruler + lane/segment DOM rendering, segment drag/trim interaction with
 * snapping, add-source handling, split/delete operations, zoom, and the
 * tool-button enable states. Pure DOM + state; canvas painting lives in
 * preview.ts.
 */
import {
  snapTargets,
  snapThresholdUs,
  timelineDurationUs,
  truncateLabel,
  type EditDecisions,
  type EditPlaybackClock,
  type EditPlaybackDirector,
  type EditSegment,
} from '@qord/editor';
import { durationsOf, sameSource, type CatalogSource } from './sources';
import { editor, magnet, commitHistory, syncHistoryButtons, ZOOMS } from './state';
import { attachWaveform } from './waveforms';
import { attachThumbnails } from './thumbnails';
import { attachSegmentScrub } from './segment-scrub';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

export function renderTimeline(
  edl: EditDecisions,
  catalog: CatalogSource[],
  clock: EditPlaybackClock,
  director: EditPlaybackDirector,
  ctx: CanvasRenderingContext2D,
  audioCtx: AudioContext,
): void {
  editor.edl = edl;
  editor.catalog = catalog;
  editor.clock = clock;
  editor.director = director;
  editor.ctx = ctx;
  editor.audioCtx = audioCtx;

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
  inner.style.width = `${ZOOMS[editor.zoomIndex] * 100}%`;
  timeline.appendChild(inner);
  editor.tracksInner = inner;

  // Time ruler: ticks spaced ≈60 px apart at the current zoom scale.
  const ruler = document.createElement('div');
  ruler.className = 'ruler';
  const pxTotal = timeline.clientWidth * ZOOMS[editor.zoomIndex];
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
      row.appendChild(segmentBlock(seg, edl, clock, duration, timeline));
    }
    inner.appendChild(row);
  }
  const playhead = document.createElement('div');
  playhead.className = 'playhead';
  playhead.id = 'playhead';
  inner.appendChild(playhead);
}

export function setZoom(index: number): void {
  const next = Math.max(0, Math.min(index, ZOOMS.length - 1));
  if (next === editor.zoomIndex) return;
  editor.zoomIndex = next;
  if (editor.edl && editor.clock && editor.director && editor.ctx && editor.audioCtx) {
    renderTimeline(editor.edl, editor.catalog ?? [], editor.clock, editor.director, editor.ctx, editor.audioCtx);
  }
}

/** Enables split/remove only when the selection exists (split also needs
 * the playhead strictly inside the selected segment's timeline span). */
export function syncToolButtons(clock: EditPlaybackClock | null): void {
  const split = document.getElementById('btn-split') as HTMLButtonElement | null;
  const remove = document.getElementById('btn-delete') as HTMLButtonElement | null;
  if (!split || !remove) return;
  const sel = editor.selected;
  let splittable = false;
  if (sel && clock) {
    const endUs = sel.startUs + (sel.toUs - sel.fromUs);
    splittable = clock.position > sel.startUs + 1000 && clock.position < endUs - 1000;
  }
  split.disabled = !splittable;
  remove.disabled = !sel;
  // Selection affordance: trim duration readout in the toolbar.
  const selDur = document.getElementById('sel-dur');
  if (selDur) selDur.textContent = sel ? `sel ${( (sel.toUs - sel.fromUs) / 1e6).toFixed(1)} s` : '';
}

/** Razor: replaces the selected segment with two segments cut at the
 * playhead (source position maps 1:1 through the trim). */
export function splitSelected(): void {
  if (!editor.edl || !editor.clock || !editor.selected) return;
  const seg = editor.selected;
  const cutUs = editor.clock.position;
  const endUs = seg.startUs + (seg.toUs - seg.fromUs);
  if (cutUs <= seg.startUs + 1000 || cutUs >= endUs - 1000) return;
  const cutSourceUs = seg.fromUs + Math.round(cutUs - seg.startUs);
  const index = editor.edl.segments.indexOf(seg);
  const head = { ...seg, toUs: cutSourceUs };
  const tail = { ...seg, fromUs: cutSourceUs, startUs: cutUs };
  editor.edl.segments.splice(index, 1, head, tail);
  editor.selected = null;
  editor.rebuild(true);
  commitHistory();
}

export function deleteSelected(): void {
  if (!editor.edl || !editor.selected) return;
  const index = editor.edl.segments.indexOf(editor.selected);
  if (index >= 0) editor.edl.segments.splice(index, 1);
  editor.selected = null;
  editor.rebuild(true);
  commitHistory();
}

function segmentBlock(
  seg: EditSegment,
  edl: EditDecisions,
  clock: EditPlaybackClock,
  duration: number,
  timeline: HTMLElement,
): HTMLElement {
  const block = document.createElement('div');
  block.className = `block${seg.lane.kind === 'audio' ? ' audio' : ''}${seg === editor.selected ? ' selected' : ''}`;
  const srcLabel = seg.source.kind === 'recording' ? `rec ${seg.source.id}` : `clip ${seg.source.shareId}`;
  const durS = ((seg.toUs - seg.fromUs) / 1e6).toFixed(1);
  const label = document.createElement('span');
  label.className = 'seg-label';
  // Readable over any filmstrip/waveform: dark chip behind light text.
  label.style.cssText = 'position:relative;z-index:2;background:rgba(0,0,0,0.6);color:#e8e8e8;' +
    'padding:1px 5px;border-radius:4px;font-size:11px;';
  label.textContent = truncateLabel(`${srcLabel} · ${durS}s`, 22);
  block.appendChild(label);
  const position = (): void => {
    block.style.left = `${(seg.startUs / duration) * 100}%`;
    block.style.width = `${((seg.toUs - seg.fromUs) / duration) * 100}%`;
  };
  position();

  // Click selects (the editing target for split/remove); the × chip removes.
  block.onclick = (): void => {
    editor.selected = seg;
    for (const b of document.querySelectorAll('.block')) {
      b.classList.remove('selected');
      (b as HTMLElement).style.boxShadow = '';
    }
    block.classList.add('selected');
    block.style.boxShadow = '0 0 0 2px #4da3ff';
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
    if (editor.selected === seg) editor.selected = null;
    editor.rebuild(true);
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
    const pxPerUs = (editor.tracksInner?.clientWidth ?? timeline.clientWidth) / duration;
    const thresholdUs = editor.snapEnabled ? snapThresholdUs(12, pxPerUs) : 0;
    const targets = snapTargets(edl.segments, seg, timelineDurationUs(edl), editor.clock ? editor.clock.position : 0);
    const sourceDur = () => durationsOf(editor.catalog ?? [])[seg.source.kind === 'recording'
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
      editor.rebuild(true);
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

  // Media visuals: waveforms on audio, filmstrips on video (async fill).
  const catalogEntry = editor.catalog.find((c) => sameSource(c.source, seg.source));
  if (seg.lane.kind === 'audio' && catalogEntry?.media.audio) {
    attachWaveform(block, seg, catalogEntry.media.audio, duration);
  } else if (seg.lane.kind === 'video' && catalogEntry) {
    attachThumbnails(block, seg, catalogEntry.media, duration);
    attachSegmentScrub(block, seg, catalogEntry.media);
  }
  return block;
}

/** Adds a picked source to its lane at the playhead (one segment per lane —
 * overlaps are a validation error, so the first free lane wins). A mixed
 * source places BOTH segments from the one file (video + audio, each on its
 * own first-free lane); the trim bounds both. */
window.addEventListener('editor-add-source', (ev) => {
  const entry = (ev as CustomEvent<CatalogSource>).detail;
  if (!editor.edl || !editor.clock) return;
  const kinds: Array<'video' | 'audio'> = entry.mediaKind === 'mixed'
    ? ['video', 'audio']
    : [entry.mediaKind];
  const len = Math.min(entry.durationUs, 5_000_000);
  for (const laneKind of kinds) {
    if (laneKind === 'audio' && !entry.media.audio) continue;
    const used = new Set(
      editor.edl.segments.filter((s) => s.lane.kind === laneKind).map((s) => s.lane.index),
    );
    let index = 0;
    while (used.has(index)) index++;
    if (index >= editor.edl.lanes[laneKind]) editor.edl.lanes[laneKind] = index + 1;
    editor.edl.segments.push({
      lane: { kind: laneKind, index },
      source: entry.source,
      fromUs: 0,
      toUs: len,
      startUs: editor.clock.position,
    });
  }
  editor.rebuild(true);
  commitHistory();
});
