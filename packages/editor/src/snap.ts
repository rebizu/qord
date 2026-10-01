/**
 * Magnetic snapping (editor-tools_20260924 phase 1): drag positions pull to
 * nearby targets — the playhead, neighbouring segment edges, whole-second
 * marks. Pure math so the threshold behavior is exactly testable; the page
 * supplies targets and the current pixels-per-microsecond scale.
 */

/** Nearest target within `thresholdUs`, or the raw value unchanged. */
export function snapTo(rawUs: number, targets: number[], thresholdUs: number): number {
  let best = rawUs;
  let bestDist = thresholdUs;
  for (const target of targets) {
    const dist = Math.abs(target - rawUs);
    if (dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }
  return best;
}

/** Snap targets for dragging `dragged`: the playhead, whole seconds, and
 * every OTHER segment's start and end edges. */
export function snapTargets(
  segments: Array<{ startUs: number; toUs: number; fromUs: number }>,
  dragged: { startUs: number; toUs: number; fromUs: number },
  durationUs: number,
  playheadUs: number,
  secondStepUs = 1_000_000,
): number[] {
  const targets = [playheadUs, 0];
  for (let t = stepCeil(secondStepUs); t <= durationUs + secondStepUs; t += secondStepUs) targets.push(t);
  for (const seg of segments) {
    if (seg === dragged) continue;
    targets.push(seg.startUs, seg.startUs + (seg.toUs - seg.fromUs));
  }
  return targets;
}

function stepCeil(step: number): number {
  return step;
}

/** Pixel threshold → microseconds at the current zoom scale. */
export function snapThresholdUs(pixels: number, pxPerUs: number): number {
  return pxPerUs > 0 ? Math.round(pixels / pxPerUs) : 0;
}

// --- Overlay drag snapping (editor-qol_20261001 phase 4): while an
// overlay is dragged, its box's left/center/right and top/middle/bottom
// lines snap to canvas edges/centers and to the same lines of the OTHER
// overlays visible at the playhead. Pure px math — the caller computes
// boxes via overlayBounds and converts the snapped anchor back to
// viewport fractions.

/** A px-space box (the overlayBounds output anchored at the proposed
 * position). */
export interface SnapBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverlaySnapResult {
  x: number;
  y: number;
  /** The active guide lines (px) that won, per axis — the preview loop
   * renders these while the drag is held. Empty when nothing snapped. */
  guides: { x: number[]; y: number[] };
}

function bestTarget(ref: number, targets: number[], threshold: number): { shift: number; guide: number } | null {
  let best: { shift: number; guide: number } | null = null;
  let bestDist = Infinity;
  for (const t of targets) {
    const dist = Math.abs(ref - t);
    if (dist <= threshold && dist < bestDist) {
      best = { shift: t - ref, guide: t };
      bestDist = dist;
    }
  }
  return best;
}

/** Snaps the proposed anchor so one of the box's edge/center lines lands
 * on a candidate line (canvas edges/centers + peer box lines) within
 * `threshold` px. x and y snap independently; the winning lines are
 * reported as active guides. Identity + empty guides when nothing is in
 * range. */
export function snapOverlayPosition(
  anchor: { x: number; y: number },
  box: SnapBox,
  others: SnapBox[],
  width: number,
  height: number,
  threshold: number,
): OverlaySnapResult {
  const xTargets = [0, width / 2, width];
  const yTargets = [0, height / 2, height];
  for (const o of others) {
    xTargets.push(o.x, o.x + o.w / 2, o.x + o.w);
    yTargets.push(o.y, o.y + o.h / 2, o.y + o.h);
  }

  const refsX = [box.x, box.x + box.w / 2, box.x + box.w];
  const refsY = [box.y, box.y + box.h / 2, box.y + box.h];

  let xShift = 0;
  let yShift = 0;
  const guides: { x: number[]; y: number[] } = { x: [], y: [] };

  const bestX = refsX
    .map((ref) => bestTarget(ref, xTargets, threshold))
    .filter((b): b is NonNullable<typeof b> => b !== null)
    .sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
  if (bestX) {
    xShift = bestX.shift;
    guides.x.push(bestX.guide);
  }
  const bestY = refsY
    .map((ref) => bestTarget(ref, yTargets, threshold))
    .filter((b): b is NonNullable<typeof b> => b !== null)
    .sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
  if (bestY) {
    yShift = bestY.shift;
    guides.y.push(bestY.guide);
  }

  return { x: anchor.x + xShift, y: anchor.y + yShift, guides };
}
