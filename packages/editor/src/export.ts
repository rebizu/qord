/**
 * Offline render plan (editor-export_20260924, stage B): turns an EDL into
 * the deterministic frame/audio work-list a renderer executes. Pure math —
 * the browser driver supplies decoders and encoders around it.
 *
 * Video: frames at the output fps; each frame lists the active layers
 * (bottom lane first) with the segment's source position and blended alpha
 * (fades × crossfade) — the compositor draws them back-to-front.
 * Audio: one placement per audio segment mapping timeline time to output
 * samples at the mixdown rate.
 */

import { overlaysActiveAt, segmentsActiveAt, type EditDecisions, type EditSegment, type TextOverlay } from './index';

export interface RenderLayer {
  segment: EditSegment;
  /** Position inside the source media for this frame. */
  sourceUs: number;
  /** Composite opacity: fades × crossfade, 0..1. */
  alpha: number;
}

export interface RenderFrame {
  us: number;
  layers: RenderLayer[];
  /** Active text overlays in z-order at this frame (EDL v3). Layout
   * resolution (fractions → pixels) happens in the shared draw path via
   * overlayLayout — preview and export stay identical. */
  overlays: TextOverlay[];
}

/** The offline video plan: `ceil(duration × fps)` frames. Layers come back
 * lane-ordered (lane 0 first = drawn first, deeper lanes over it). */
export function renderPlan(edl: EditDecisions, fps: number): RenderFrame[] {
  const durationUs = maxEndUs(edl);
  const frameCount = Math.max(0, Math.ceil((durationUs / 1e6) * fps));
  const frames: RenderFrame[] = [];
  for (let i = 0; i < frameCount; i++) {
    const us = Math.round((i * 1e6) / fps);
    // The video plan carries pixel layers only — audio is placed by
    // audioMixdown at the mixdown rate.
    const layers = segmentsActiveAt(edl, us)
      .filter((seg) => seg.lane.kind === 'video')
      .slice()
      .sort((a, b) => a.lane.index - b.lane.index)
      .map((segment) => ({
        segment,
        sourceUs: segment.fromUs + (us - segment.startUs),
        alpha: layerAlpha(segment, us),
      }));
    frames.push({ us, layers, overlays: overlaysActiveAt(edl, us) });
  }
  return frames;
}

/** Blend fraction for a layer: fades × crossfade. */
function layerAlpha(seg: EditSegment, us: number): number {
  let alpha = 1;
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  if (seg.fadeInUs !== undefined && seg.fadeInUs > 0) {
    alpha *= Math.max(0, Math.min(1, rel / seg.fadeInUs));
  }
  if (seg.fadeOutUs !== undefined && seg.fadeOutUs > 0) {
    alpha *= Math.max(0, Math.min(1, (span - rel) / seg.fadeOutUs));
  }
  if (seg.transition?.kind === 'crossfade' && seg.transition.us > 0) {
    alpha *= Math.max(0, Math.min(1, (us - seg.startUs) / seg.transition.us));
  }
  return alpha;
}

function maxEndUs(edl: EditDecisions): number {
  const segmentEnd = edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0,
  );
  // Overlays can outlive the last segment — they render over black.
  return (edl.overlays ?? []).reduce((max, ov) => Math.max(max, ov.endUs), segmentEnd);
}

export interface AudioPlacement {
  segment: EditSegment;
  /** Output sample range this segment occupies. */
  startSample: number;
  endSample: number;
  /** Source sample range (trim) at the output rate. */
  sourceFromSample: number;
  sourceToSample: number;
}

/** Places every audio segment's trim on the output timeline at `rate`. */
export function audioMixdown(edl: EditDecisions, rate: number): AudioPlacement[] {
  return edl.segments
    .filter((seg) => seg.lane.kind === 'audio')
    .map((seg) => ({
      segment: seg,
      startSample: Math.round((seg.startUs / 1e6) * rate),
      endSample: Math.round(((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6) * rate),
      sourceFromSample: Math.round((seg.fromUs / 1e6) * rate),
      sourceToSample: Math.round((seg.toUs / 1e6) * rate),
    }));
}

/** The QOV END marker: FF followed by nine zero bytes — the recorder's
 * finalization writes the same layout. */
export const QOV_END_MARKER = new Uint8Array([
  0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);
