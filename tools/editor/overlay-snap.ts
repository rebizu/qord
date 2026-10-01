/**
 * Overlay drag snapping (editor-qol_20261001 phase 4): browser wiring over
 * @qord/editor's snapOverlayPosition. During a move-drag the proposed
 * anchor is snapped so the dragged box's edge/center lines land on canvas
 * edges/centers or the lines of peers visible at the playhead; the winning
 * lines render as guides in the preview loop (via drawOverlayHandles).
 * Pure pointer + paint wiring — the math is node-tested.
 */
import { overlayBounds, snapOverlayPosition, type SnapBox, type TextOverlay } from '@qord/editor';
import { editor } from './state';
import { measureText } from './overlays';

const SNAP_THRESHOLD_PX = 8;

let guides: { x: number[]; y: number[] } = { x: [], y: [] };

function boundsAt(ov: TextOverlay, width: number, height: number, us: number): SnapBox | null {
  const b = overlayBounds(ov, width, height, us, measureText);
  if (b === null) return null;
  return { x: b.left, y: b.top, w: b.width, h: b.height };
}

/** Snap-context snapshot at move-drag start: the peers (other overlays
 * active at the playhead) as px boxes. */
export function beginOverlaySnap(width: number, height: number, us: number): void {
  guides = { x: [], y: [] };
  const sel = editor.selectedOverlay;
  if (!sel || !editor.edl) return;
  void width;
  void height;
  void us;
}

/** Applies snapping to a move-drag's proposed anchor (fractions). Returns
 * the (possibly adjusted) fractions; updates the active guide state. */
export function applyOverlaySnap(
  sel: TextOverlay,
  proposedX: number,
  proposedY: number,
  width: number,
  height: number,
  us: number,
): { x: number; y: number } {
  guides = { x: [], y: [] };
  if (!editor.edl) return { x: proposedX, y: proposedY };
  const hypothetical: TextOverlay = { ...sel, x: proposedX, y: proposedY };
  const box = boundsAt(hypothetical, width, height, us);
  if (!box) return { x: proposedX, y: proposedY };
  const others: SnapBox[] = [];
  for (const ov of editor.edl.overlays ?? []) {
    if (ov === sel) continue;
    if (us < ov.startUs || us >= ov.endUs) continue;
    const peer = boundsAt(ov, width, height, us);
    if (peer) others.push(peer);
  }
  const snapped = snapOverlayPosition(
    { x: proposedX * width, y: proposedY * height },
    box, others, width, height, SNAP_THRESHOLD_PX,
  );
  guides = snapped.guides;
  return { x: snapped.x / width, y: snapped.y / height };
}

/** Drag ended — guides disappear. */
export function clearOverlaySnap(): void {
  guides = { x: [], y: [] };
}

/** Renders the active guide lines. Called from drawOverlayHandles (the
 * preview loop) so guides paint over the composite while dragging. */
export function drawSnapGuides(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  height: number,
  width: number,
): void {
  if (guides.x.length === 0 && guides.y.length === 0) return;
  ctx.save();
  ctx.strokeStyle = '#ff6b5e';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  for (const x of guides.x) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
  }
  for (const y of guides.y) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}
