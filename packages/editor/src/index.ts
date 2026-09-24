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
}

export interface EditDecisions {
  lanes: { video: number; audio: number };
  segments: EditSegment[];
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
    const duration = sourceDurationsUs[sourceKey(seg.source)];
    if (duration !== undefined && seg.toUs > duration) {
      problems.push(`trim beyond source duration (${seg.source.kind})`);
      continue;
    }
    // One segment per lane at any instant — overlaps are ambiguous to
    // composite/mix and v1 keeps them out (arrange instead).
    const laneKey = `${laneKind}:${seg.lane.index}`;
    for (const other of occupied.get(laneKey) ?? []) {
      if (seg.startUs < other.startUs + (other.toUs - other.fromUs)
        && other.startUs < seg.startUs + (seg.toUs - seg.fromUs)) {
        problems.push(`segments overlap on ${laneKey}`);
        break;
      }
    }
    occupied.set(laneKey, [...(occupied.get(laneKey) ?? []), seg]);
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

/** All segments whose timeline span covers `us`. */
export function segmentsActiveAt(edl: EditDecisions, us: number): EditSegment[] {
  return edl.segments.filter(
    (seg) => us >= seg.startUs && us < seg.startUs + (seg.toUs - seg.fromUs),
  );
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
