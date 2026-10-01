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
  /** EDL v5 (editor-qol_20261001): draw opacity, 0–1, default 1.
   * Multiplied into the shared draw path's globalAlpha. */
  opacity?: number;
  /** EDL v5: wrap width as a viewport-width fraction (0.05–1) — text
   * greedy-wraps to it (explicit \n stays a hard break). Absent = no wrap. */
  maxWidth?: number;
  /** EDL v5: font palette key (sans | serif | mono). Direct fontFamily
   * (above) wins when both are set. */
  font?: OverlayFontKey;
}

export type OverlayFontKey = 'sans' | 'serif' | 'mono';

/** The fixed palette → canvas font stacks (deterministic across preview,
 * export and the share page). */
export const OVERLAY_FONT_STACKS: Record<OverlayFontKey, string> = {
  sans: 'sans-serif',
  serif: 'Georgia, serif',
  mono: 'monospace',
};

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
    if (ov.opacity !== undefined
      && !(typeof ov.opacity === 'number' && Number.isFinite(ov.opacity) && ov.opacity >= 0 && ov.opacity <= 1)) {
      problems.push('overlay opacity must be a fraction in [0,1]');
    }
    if (ov.maxWidth !== undefined
      && !(typeof ov.maxWidth === 'number' && Number.isFinite(ov.maxWidth) && ov.maxWidth >= 0.05 && ov.maxWidth <= 1)) {
      problems.push('overlay maxWidth must be a fraction in [0.05,1]');
    }
    if (ov.font !== undefined && !(ov.font in OVERLAY_FONT_STACKS)) {
      problems.push(`overlay font must be one of ${Object.keys(OVERLAY_FONT_STACKS).join('/')}`);
    }
  }
  return problems;
}

/** Greedy word-wrap at `maxWidthPx` (editor-qol_20261001): whole words
 * pack by the injected measurer; a word wider than the line gets its own
 * line; explicit `\n` stays a hard break. */
export function wrapOverlayText(
  text: string,
  maxWidthPx: number,
  fontPx: number,
  fontFamily: string,
  measure: TextMeasurer,
): string[] {
  const out: string[] = [];
  for (const segment of text.split('\n')) {
    const words = segment.split(' ');
    let line = '';
    for (const word of words) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (measure(candidate, fontPx, fontFamily) <= maxWidthPx || line === '') {
        line = candidate;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

/** Reorders an overlays array WITHOUT mutating it (editor-qol_20261001):
 * array order is z-order (v3 rule, last drawn on top), so bring-forward is
 * +1 and send-backward is −1, both clamped to the array bounds. Returns a
 * new array — the editor's history snapshots stringify the live EDL, and
 * the panel assigns the result before committing. */
export function moveOverlay<T>(overlays: T[], index: number, delta: number): T[] {
  const next = [...overlays];
  const target = index + delta;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length || delta === 0) {
    return next;
  }
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved!);
  return next;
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

/** Line stacking: line height = fontPx × this (multi-line overlays). */
export const OVERLAY_LINE_HEIGHT = 1.2;

/** Injected text width measurer (px). The browser passes a
 * ctx.measureText-backed closure; node tests pass a stub — the geometry
 * core never touches a canvas. */
export type TextMeasurer = (line: string, fontPx: number, fontFamily: string) => number;

/** Splits overlay text into drawn lines (explicit `\n`). Empty segments
 * are legal — they render as blank lines and count toward the height. */
export function overlayLines(text: string): string[] {
  return text.split('\n');
}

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
    // EDL v5: the palette key resolves to a fixed stack; a direct
    // fontFamily (legacy/direct) wins when both are present.
    fontFamily: overlay.fontFamily
      ?? (overlay.font !== undefined ? OVERLAY_FONT_STACKS[overlay.font] : undefined)
      ?? OVERLAY_DEFAULTS.fontFamily,
  };
}

/** Axis-aligned bounds of an overlay's drawn text, in UNROTATED text space
 * (the rect rotates with `rotation` around the anchor — consumers inverse-
 * rotate points or rotate the rect for display). Horizontal: align-aware
 * (left starts at the anchor, right ends at it). Vertical: the line block
 * is centered on the anchor — a single line's glyph middle lands exactly on
 * the anchor, matching the historic draw. */
export interface OverlayBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Anchor in output px + rotation, for handle drawing/consumers. */
  anchorX: number;
  anchorY: number;
  rotation: number;
  /** Per-line layout (text, y offset of the line's vertical center from
   * the block top, px width) — the draw path and handles share it. */
  lines: Array<{ text: string; centerY: number; width: number }>;
}

export function overlayBounds(
  overlay: TextOverlay,
  width: number,
  height: number,
  us: number,
  measure: TextMeasurer,
): OverlayBounds | null {
  const lay = overlayLayout(overlay, width, height, us);
  if (lay === null) return null;
  // EDL v5: maxWidth (viewport-width fraction) greedy-wraps the text —
  // explicit \n stays a hard break; absent maxWidth keeps plain \n split.
  const lines = overlay.maxWidth !== undefined
    ? wrapOverlayText(lay.text, overlay.maxWidth * width, lay.fontPx, lay.fontFamily, measure)
    : overlayLines(lay.text);
  const lineHeightPx = lay.fontPx * OVERLAY_LINE_HEIGHT;
  const blockHeight = lines.length * lineHeightPx;
  // Line i's vertical center sits at (i + 0.5) × lineHeight from the block
  // top (index-based — duplicate lines must not collapse).
  const laid = lines.map((text, i) => ({
    text,
    centerY: (i + 0.5) * lineHeightPx,
    width: measure(text, lay.fontPx, lay.fontFamily),
  }));
  const blockWidth = laid.reduce((max, l) => Math.max(max, l.width), 0);
  const left = lay.align === 'left' ? lay.x
    : lay.align === 'right' ? lay.x - blockWidth
    : lay.x - blockWidth / 2;
  return {
    left,
    top: lay.y - blockHeight / 2,
    width: blockWidth,
    height: blockHeight,
    anchorX: lay.x,
    anchorY: lay.y,
    rotation: lay.rotation,
    lines: laid,
  };
}

/** The TOPMOST (latest in EDL array order) active overlay whose rotated
 * text rect contains the point, or null. Carries a small click padding so
 * thin text is grabbable. */
export function overlayHitTest(
  overlays: TextOverlay[],
  px: number,
  py: number,
  width: number,
  height: number,
  us: number,
  measure: TextMeasurer,
): TextOverlay | null {
  const PAD = 4;
  for (let i = overlays.length - 1; i >= 0; i--) {
    const b = overlayBounds(overlays[i]!, width, height, us, measure);
    if (b === null) continue;
    // Canvas point → text-local coords: inverse-rotate the anchor-relative
    // offset (ctx.rotate(θ) with y-down maps local (u,v) → (u·cosθ − v·sinθ,
    // u·sinθ + v·cosθ); its inverse is the transpose).
    const dx = px - b.anchorX;
    const dy = py - b.anchorY;
    const rad = (-b.rotation * Math.PI) / 180;
    const u = dx * Math.cos(rad) - dy * Math.sin(rad);
    const v = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (
      u >= b.left - b.anchorX - PAD && u <= b.left - b.anchorX + b.width + PAD
      && v >= b.top - b.anchorY - PAD && v <= b.top - b.anchorY + b.height + PAD
    ) {
      return overlays[i]!;
    }
  }
  return null;
}

/** Truncates a label to `maxChars` with a trailing ellipsis when cut. */
export function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  if (maxChars <= 1) return '…';
  return label.slice(0, maxChars - 1) + '…';
}
