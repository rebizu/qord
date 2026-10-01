/**
 * Clip-editor core (clip-editor_20260924): the edit-decision-list model,
 * structural validation, and timeline math shared by the editor UI and the
 * playback engine. Framework-free — the browser layers (canvas composite,
 * WebAudio mix, decoders) live in apps/web and inject what they need.
 *
 * Envelope-only spirit: an EDL references sources and microseconds; nothing
 * here touches media bytes.
 */

export * from './playback';
export * from './snap';
export * from './history';
export * from './export';
import { validateOverlays, type TextOverlay } from './overlays';
export * from './peaks';
export * from './overlays';
export * from './classify';
export * from './scrub';

/** A timeline source: a recorded sid file (by recording id) or a client-cut
 * clip (by share id). Durations live with the source catalog, not here. */
export type EditSourceRef =
  | { kind: 'recording'; id: number }
  | { kind: 'clip'; shareId: string };

export interface EditLaneRef {
  kind: 'video' | 'audio';
  index: number;
}

/** One placed trim: source bytes [fromUs, toUs) drawn/mixed at `startUs` on
 * the timeline. Video lanes composite (topmost lane wins per pixel region);
 * audio lanes mix additively. */
export interface EditSegment {
  lane: EditLaneRef;
  source: EditSourceRef;
  fromUs: number;
  toUs: number;
  startUs: number;
  /** Fade from black (video) / silence (audio) over the first N µs. */
  fadeInUs?: number;
  /** Fade to black / silence over the last N µs. */
  fadeOutUs?: number;
  /** Crossfade with the PREVIOUS segment on the same lane: the incoming
   * segment overlaps the outgoing by exactly this much and blends in. */
  transition?: { kind: 'crossfade'; us: number };
  /** EDL v4 (editor-share-mix_20261001): per-segment loudness, 0–2 with
   * default 1 (0 = mute). Audio semantics — the video composite ignores
   * it. Fades compose multiplicatively (segmentAudioParams). */
  gain?: number;
  /** EDL v4: stereo pan, −1 (left) … 1 (right), default 0 (center);
   * position-independent. */
  pan?: number;
}

/** The ONE audio-param derivation (editor-share-mix_20261001): consumed by
 * BOTH the preview WebAudio graph and the export OfflineAudioContext
 * mixdown, so loudness/pan cannot drift between what you hear and what
 * renders. Fades compose multiplicatively into gain (a fade never lets a
 * muted segment through; a half-faded segment is base × fraction); pan is
 * position-independent. */
export function segmentAudioParams(seg: EditSegment, us: number): { gain: number; pan: number } {
  return { gain: (seg.gain ?? 1) * fadeAlpha(seg, us), pan: seg.pan ?? 0 };
}

/** Blend fraction for an incoming crossfade segment at timeline position
 * `us`: 0 at window start, 1 at window end (undefined transition → 1). */
export function crossfadeAlpha(seg: EditSegment, us: number): number {
  if (!seg.transition || seg.transition.us <= 0) return 1;
  return clamp01((us - seg.startUs) / seg.transition.us);
}

/** Brightness/gain fraction from the segment's fades at timeline position
 * `us` (fades are relative to the segment's own timeline span). */
export function fadeAlpha(seg: EditSegment, us: number): number {
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  let alpha = 1;
  if (seg.fadeInUs !== undefined && seg.fadeInUs > 0) {
    alpha *= clamp01(rel / seg.fadeInUs);
  }
  if (seg.fadeOutUs !== undefined && seg.fadeOutUs > 0) {
    alpha *= clamp01((span - rel) / seg.fadeOutUs);
  }
  return alpha;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export interface EditDecisions {
  lanes: { video: number; audio: number };
  segments: EditSegment[];
  /** EDL v3 (editor-polish_20260925): timed text overlays. Optional — v2
   * EDLs without the field validate and render unchanged. Array order is
   * z-order (last drawn on top). */
  overlays?: TextOverlay[];
}

/** Stable key for the source-catalog duration map. */
export function sourceKey(source: EditSourceRef): string {
  return source.kind === 'recording' ? `recording:${source.id}` : `clip:${source.shareId}`;
}

function isFiniteNonNegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

/** Structural validation. `sourceDurationsUs` maps sourceKey → known source
 * length (probe results); unknown sources skip the bound check. Returns the
 * list of problems — empty means playable. */
export function validateEdl(
  value: unknown,
  sourceDurationsUs: Record<string, number>,
): string[] {
  const problems: string[] = [];
  const edl = value as EditDecisions | null;
  if (edl === null || typeof edl !== 'object') return ['EDL is not an object'];
  if (!edl.lanes || typeof edl.lanes !== 'object') return ['EDL has no lanes'];
  if (!Number.isInteger(edl.lanes.video) || edl.lanes.video < 0) problems.push('video lane count invalid');
  if (!Number.isInteger(edl.lanes.audio) || edl.lanes.audio < 0) problems.push('audio lane count invalid');
  if (!Array.isArray(edl.segments)) {
    problems.push('segments is not an array');
    return problems;
  }

  const occupied = new Map<string, EditSegment[]>();
  for (const seg of edl.segments as EditSegment[]) {
    if (!seg || typeof seg !== 'object') {
      problems.push('segment is not an object');
      continue;
    }
    const laneKind = seg.lane?.kind;
    if (laneKind !== 'video' && laneKind !== 'audio') {
      problems.push('segment lane kind invalid');
      continue;
    }
    if (!Number.isInteger(seg.lane.index) || seg.lane.index < 0 || seg.lane.index >= edl.lanes[laneKind]) {
      problems.push(`lane index ${seg.lane?.index} beyond ${laneKind} lane count`);
      continue;
    }
    if (!seg.source || (seg.source.kind !== 'recording' && seg.source.kind !== 'clip')) {
      problems.push('segment source invalid');
      continue;
    }
    if (seg.source.kind === 'recording' && !Number.isInteger(seg.source.id)) {
      problems.push('recording id invalid');
      continue;
    }
    if (seg.source.kind === 'clip' && typeof seg.source.shareId !== 'string') {
      problems.push('clip share id invalid');
      continue;
    }
    if (!isFiniteNonNegative(seg.fromUs) || !isFiniteNonNegative(seg.toUs) || !isFiniteNonNegative(seg.startUs)) {
      problems.push('segment times must be non-negative finite numbers');
      continue;
    }
    if (seg.fromUs >= seg.toUs) {
      problems.push('empty or reversed trim (fromUs >= toUs)');
      continue;
    }
    // Fades live inside the segment's own span.
    const span = seg.toUs - seg.fromUs;
    for (const [field, value] of [['fadeInUs', seg.fadeInUs], ['fadeOutUs', seg.fadeOutUs]] as const) {
      if (value === undefined) continue;
      if (!isFiniteNonNegative(value) || value > span) {
        problems.push(`${field} must be within the segment span`);
      } else if (seg.fadeInUs !== undefined && seg.fadeOutUs !== undefined
        && seg.fadeInUs + seg.fadeOutUs > span) {
        problems.push('fadeIn + fadeOut exceed the segment span');
      }
    }
    // EDL v4 (editor-share-mix_20261001): per-segment loudness/pan bounds.
    for (const [field, value, lo, hi] of [
      ['gain', seg.gain, 0, 2],
      ['pan', seg.pan, -1, 1],
    ] as const) {
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < lo || value > hi) {
        problems.push(`${field} must be a finite number in [${lo}, ${hi}]`);
      }
    }
    const duration = sourceDurationsUs[sourceKey(seg.source)];
    if (duration !== undefined && seg.toUs > duration) {
      problems.push(`trim beyond source duration (${seg.source.kind})`);
      continue;
    }
    // Overlap on a lane is allowed ONLY as a declared crossfade: the
    // incoming segment may overlap the previous segment's tail by up to
    // its transition.us, and the crossfade must fit the incoming span.
    const laneKey = `${laneKind}:${seg.lane.index}`;
    let overlapUs = 0;
    for (const other of occupied.get(laneKey) ?? []) {
      const otherEnd = other.startUs + (other.toUs - other.fromUs);
      if (seg.startUs < otherEnd && other.startUs < seg.startUs + (seg.toUs - seg.fromUs)) {
        overlapUs = Math.max(overlapUs, otherEnd - seg.startUs);
      }
    }
    const declared = seg.transition?.kind === 'crossfade' && isFiniteNonNegative(seg.transition.us)
      ? seg.transition.us : 0;
    if (seg.transition !== undefined && (seg.transition.kind !== 'crossfade' || declared <= 0)) {
      problems.push('unknown transition kind');
    }
    if (overlapUs > declared) {
      problems.push(`segments overlap on ${laneKey} (declared crossfade ${declared} µs < overlap ${overlapUs} µs)`);
    }
    if (declared > 0 && declared > seg.toUs - seg.fromUs) {
      problems.push('crossfade longer than the incoming segment');
    }
    occupied.set(laneKey, [...(occupied.get(laneKey) ?? []), seg]);
  }
  if (edl.overlays !== undefined) {
    problems.push(...validateOverlays(edl.overlays));
  }
  return problems;
}

/** Total timeline length in microseconds (furthest segment end). */
export function timelineDurationUs(edl: EditDecisions): number {
  return edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0,
  );
}

/** All segments whose timeline span covers `us`. A segment extended by a
 * follower's declared crossfade stays active through the blend window. */
export function segmentsActiveAt(edl: EditDecisions, us: number): EditSegment[] {
  return edl.segments.filter((seg) => {
    let endUs = seg.startUs + (seg.toUs - seg.fromUs);
    for (const follower of edl.segments) {
      if (follower === seg || follower.lane.kind !== seg.lane.kind
        || follower.lane.index !== seg.lane.index) continue;
      if (follower.transition?.kind !== 'crossfade') continue;
      const followerOverlap = follower.startUs < endUs ? endUs - follower.startUs : 0;
      if (followerOverlap <= 0 || followerOverlap > follower.transition.us) continue;
      endUs = Math.max(endUs, follower.startUs + follower.transition.us);
    }
    return us >= seg.startUs && us < endUs;
  });
}

/** The active segment on one lane at `us`, or null (nothing placed/started). */
export function segmentAt(edl: EditDecisions, lane: EditLaneRef, us: number): EditSegment | null {
  return (
    segmentsActiveAt(edl, us).find(
      (seg) => seg.lane.kind === lane.kind && seg.lane.index === lane.index,
    ) ?? null
  );
}

/** Pulls a segment's trim back inside a probed source duration (trim-handle
 * releases clamp here so the EDL can never reference bytes past the source). */
export function clampSegmentToSource(seg: EditSegment, sourceDurationUs: number): EditSegment {
  return { ...seg, toUs: Math.min(seg.toUs, sourceDurationUs) };
}

// --- Honest probe math (editor-qol_20261001 phase 1). Publishers stamp
// chunk timestamps from their own clock (bot stream-uptime,
// performance.now()), so a file's ABSOLUTE stamps are not timeline time.
// Everything here takes structural chunks — @qord/editor stays
// format-blind — and the QOV END marker (type 0xFF, stamped 0) never
// participates, or it would zero an uptime file's t0.

/** Structural chunk the probe math reads. */
export interface ProbeChunk {
  timestamp: number;
  type: number;
}

/** Honest media span in µs: max − min over MEDIA chunks (END excluded).
 * Zero-based indexes are unchanged (max − min == max when min === 0); a
 * stream-uptime file reports its real span instead of uptime + span. */
export function probeSpanUs(chunks: ReadonlyArray<ProbeChunk> | null | undefined): number {
  let min = Infinity;
  let max = -Infinity;
  for (const c of chunks ?? []) {
    if (c.type === 0xff) continue;
    if (c.timestamp < min) min = c.timestamp;
    if (c.timestamp > max) max = c.timestamp;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return 0;
  return Math.max(0, max - min);
}

/** The first media chunk's timestamp (t0) in µs — the offset every trim
 * position must be rebased by. END (stamped 0) never counts, or an uptime
 * file's t0 would collapse to 0. Empty/absent → 0. */
export function probeT0Us(chunks: ReadonlyArray<ProbeChunk> | null | undefined): number {
  let min = Infinity;
  for (const c of chunks ?? []) {
    if (c.type === 0xff) continue;
    if (c.timestamp < min) min = c.timestamp;
  }
  return Number.isFinite(min) ? min : 0;
}

/** Newest chunk whose t0-relative timestamp ≤ `us` (binary search) — the
 * t0-aware frameIndexAt. `us` is CONTENT time (0 = first media chunk).
 * The END chunk (type 0xFF, stamped 0) is a TERMINATOR — always last in a
 * finalized file — and is excluded from the search domain: keeping it in
 * would break the timestamps' monotonic order (its 0 stamp sorts below an
 * uptime file's media stamps). */
export function chunkIndexAt(chunks: ReadonlyArray<ProbeChunk>, us: number, t0Us = 0): number {
  let hi = chunks.length - 1;
  if (hi >= 0 && chunks[hi]!.type === 0xff) hi--;
  let lo = 0;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (chunks[mid]!.timestamp - t0Us <= us) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}
