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
