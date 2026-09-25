/**
 * EDL v3 text overlays (editor-polish_20260925): timed text composited over
 * the video render — in preview AND baked into exported .qov (shared draw
 * path). Additive over v2: an EDL without `overlays` is unchanged.
 *
 * Position is viewport fractions (0–1); fontSize is px at the 360p
 * reference height and scales with the output height so preview and export
 * render identically.
 */

import type { EditDecisions } from './index';

function isFiniteNonNegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

export type OverlayAlign = 'left' | 'center' | 'right';

export interface TextOverlay {
  text: string;
  startUs: number;
  endUs: number;
  /** Anchor as viewport fractions; defaults 0.5 / 0.9. */
  x?: number;
  y?: number;
  /** px at the 360p reference height (default 24), scaled to output. */
  fontSize?: number;
  /** Any CSS color (default '#ffffff'). */
  color?: string;
  /** Horizontal anchor semantics (default 'center'). */
  align?: OverlayAlign;
  /** Degrees clockwise around the anchor (default 0). */
  rotation?: number;
  fontFamily?: string;
}

export const OVERLAY_DEFAULTS = {
  x: 0.5,
  y: 0.9,
  fontSize: 24,
  color: '#ffffff',
  align: 'center' as OverlayAlign,
  rotation: 0,
  fontFamily: 'sans-serif',
};

const ALIGNS: OverlayAlign[] = ['left', 'center', 'right'];

/** Edl-level validation for the overlays array (called from validateEdl). */
export function validateOverlays(value: unknown): string[] {
  const problems: string[] = [];
  if (!Array.isArray(value)) return ['overlays is not an array'];
  const overlays = value as TextOverlay[];
  for (const ov of overlays) {
    if (!ov || typeof ov !== 'object') {
      problems.push('overlay is not an object');
      continue;
    }
    if (typeof ov.text !== 'string' || ov.text.trim().length === 0) {
      problems.push('overlay text must be a non-empty string');
      continue;
    }
    if (!isFiniteNonNegative(ov.startUs) || !isFiniteNonNegative(ov.endUs)
      || ov.startUs >= ov.endUs) {
      problems.push(`overlay range invalid for '${ov.text.slice(0, 20)}'`);
      continue;
    }
    for (const field of ['x', 'y'] as const) {
      const v = ov[field];
      if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
        problems.push(`overlay ${field} must be a fraction in [0,1]`);
      }
    }
    if (ov.fontSize !== undefined && !(typeof ov.fontSize === 'number' && Number.isFinite(ov.fontSize) && ov.fontSize > 0)) {
      problems.push('overlay fontSize must be a positive number');
    }
    if (ov.color !== undefined && typeof ov.color !== 'string') {
      problems.push('overlay color must be a string');
    }
    if (ov.align !== undefined && !ALIGNS.includes(ov.align)) {
      problems.push(`overlay align must be one of ${ALIGNS.join('/')}`);
    }
    if (ov.rotation !== undefined && !(typeof ov.rotation === 'number' && Number.isFinite(ov.rotation))) {
      problems.push('overlay rotation must be a finite number');
    }
    if (ov.fontFamily !== undefined && typeof ov.fontFamily !== 'string') {
      problems.push('overlay fontFamily must be a string');
    }
  }
  return problems;
}

/** All overlays whose time range covers `us`, in EDL array order (= z-order,
 * last drawn on top). */
export function overlaysActiveAt(edl: EditDecisions, us: number): TextOverlay[] {
  return (edl.overlays ?? []).filter((ov) => us >= ov.startUs && us < ov.endUs);
}

export interface OverlayLayout {
  text: string;
  /** Anchor in output pixels. */
  x: number;
  y: number;
  fontPx: number;
  color: string;
  align: OverlayAlign;
  rotation: number;
  fontFamily: string;
}

const REF_HEIGHT = 360;

/** Resolves an overlay to concrete output pixels at time `us`, or null when
 * it is not active. Shared by preview AND export — one draw path. */
export function overlayLayout(
  overlay: TextOverlay,
  width: number,
  height: number,
  us: number,
): OverlayLayout | null {
  if (us < overlay.startUs || us >= overlay.endUs) return null;
  const scale = height / REF_HEIGHT;
  return {
    text: overlay.text,
    x: (overlay.x ?? OVERLAY_DEFAULTS.x) * width,
    y: (overlay.y ?? OVERLAY_DEFAULTS.y) * height,
    fontPx: (overlay.fontSize ?? OVERLAY_DEFAULTS.fontSize) * scale,
    color: overlay.color ?? OVERLAY_DEFAULTS.color,
    align: overlay.align ?? OVERLAY_DEFAULTS.align,
    rotation: overlay.rotation ?? OVERLAY_DEFAULTS.rotation,
    fontFamily: overlay.fontFamily ?? OVERLAY_DEFAULTS.fontFamily,
  };
}

/** Truncates a label to `maxChars` with a trailing ellipsis when cut. */
export function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  if (maxChars <= 1) return '…';
  return label.slice(0, maxChars - 1) + '…';
}
