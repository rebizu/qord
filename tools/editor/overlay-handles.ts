/**
 * Overlay canvas handles (editor-followups_20260928 phase 2): direct
 * manipulation for text overlays on the preview stage — click to select
 * (topmost-first), drag to move, a rotation handle and a font-size handle
 * on the selected overlay's frame. Geometry comes from @qord/editor's
 * node-tested overlayBounds/overlayHitTest; this module is pure pointer +
 * paint wiring. The overlay panel (overlays.ts) listens for selection
 * changes and highlights the matching row.
 */
import { overlayBounds, overlayHitTest, type TextOverlay } from '@qord/editor';
import { editor, commitHistory } from './state';
import { measureText } from './overlays';
import { applyOverlaySnap, beginOverlaySnap, clearOverlaySnap, drawSnapGuides } from './overlay-snap';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};

const HANDLE_GRAB_PX = 10;
const ROTATE_ARM_PX = 26;

type DragMode = 'move' | 'rotate' | 'size' | null;

let wired = false;
let mode: DragMode = null;
/** Drag-start snapshots (canvas px / degrees / font px at the 360p ref). */
let start = { px: 0, py: 0, x: 0, y: 0, rotation: 0, fontPx: 0, dist: 1 };

/** Canvas-pixel coords of a pointer event over the stage. */
function canvasPoint(ev: PointerEvent, canvas: HTMLCanvasElement): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
    y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
  };
}

/** Handle positions for the selected overlay (canvas px, rotation applied). */
function handlePoints(b: NonNullable<ReturnType<typeof overlayBounds>>): {
  rotate: { x: number; y: number };
  size: { x: number; y: number };
} {
  const rad = (b.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // y-down canvas: ctx.rotate(θ) maps local (u,v) → (u·cosθ − v·sinθ, u·sinθ + v·cosθ).
  const local = (u: number, v: number): { x: number; y: number } => ({
    x: b.anchorX + u * cos - v * sin,
    y: b.anchorY + u * sin + v * cos,
  });
  return {
    rotate: local(b.left - b.anchorX + b.width + ROTATE_ARM_PX, 0),
    size: local(b.left - b.anchorX + b.width, b.top - b.anchorY + b.height),
  };
}

/** Debug/driver surface: the selected overlay's handle points in canvas px
 * (the gate drives the exact handles the module draws — no mirrored math). */
export function selectedOverlayHandles(): { rotate: { x: number; y: number }; size: { x: number; y: number } } | null {
  const sel = editor.selectedOverlay;
  if (!sel || !editor.ctx) return null;
  const b = overlayBounds(sel, editor.ctx.canvas.width, editor.ctx.canvas.height, currentUs(), measureText);
  return b ? handlePoints(b) : null;
}

/** Deselects and notifies the panel. */
export function deselectOverlay(): void {
  editor.selectedOverlay = null;
  window.dispatchEvent(new CustomEvent('editor-overlay-selected'));
}

function selectOverlay(ov: TextOverlay): void {
  editor.selectedOverlay = ov;
  window.dispatchEvent(new CustomEvent('editor-overlay-selected'));
}

/** Wires the stage pointer handlers + overlay keyboard. Idempotent. */
export function wireOverlayHandles(): void {
  const canvas = $('stage') as HTMLCanvasElement;
  if (wired) return;
  wired = true;

  canvas.addEventListener('pointerdown', (ev) => {
    if (!editor.edl) return;
    const pt = canvasPoint(ev, canvas);

    // Handles of the already-selected overlay win (they sit on top).
    const sel = editor.selectedOverlay;
    if (sel) {
      const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
      if (b) {
        const { rotate, size } = handlePoints(b);
        const near = (p: { x: number; y: number }): boolean =>
          Math.hypot(pt.x - p.x, pt.y - p.y) <= HANDLE_GRAB_PX;
        if (near(rotate) || near(size)) {
          mode = near(rotate) ? 'rotate' : 'size';
          start = {
            px: pt.x, py: pt.y,
            x: sel.x ?? 0.5, y: sel.y ?? 0.9,
            rotation: sel.rotation ?? 0,
            fontPx: sel.fontSize ?? 24,
            dist: Math.max(1, Math.hypot(pt.x - b.anchorX, pt.y - b.anchorY)),
          };
          try { canvas.setPointerCapture(ev.pointerId); } catch { /* synthetic pointer */ }
          ev.preventDefault();
          return;
        }
      }
    }

    // Body hit-test: select + begin a move drag, or deselect on a miss.
    const hit = overlayHitTest(editor.edl.overlays ?? [], pt.x, pt.y, canvas.width, canvas.height, currentUs(), measureText);
    if (hit) {
      selectOverlay(hit);
      mode = 'move';
      start = {
        px: pt.x, py: pt.y,
        x: hit.x ?? 0.5, y: hit.y ?? 0.9,
        rotation: hit.rotation ?? 0,
        fontPx: hit.fontSize ?? 24,
        dist: 1,
      };
      try { canvas.setPointerCapture(ev.pointerId); } catch { /* synthetic pointer */ }
      ev.preventDefault();
    } else if (editor.selectedOverlay) {
      deselectOverlay();
    }
    if (mode === 'move') beginOverlaySnap(canvas.width, canvas.height, currentUs());
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (mode === null) return;
    const sel = editor.selectedOverlay;
    if (!sel) return;
    const pt = canvasPoint(ev, canvas);
    if (mode === 'move') {
      const proposed = {
        x: clamp01(start.x + (pt.x - start.px) / canvas.width),
        y: clamp01(start.y + (pt.y - start.py) / canvas.height),
      };
      // editor-qol_20261001 phase 4: snap the proposed anchor to canvas/
      // peer lines before committing it to the overlay.
      const snapped = applyOverlaySnap(sel, proposed.x, proposed.y, canvas.width, canvas.height, currentUs());
      sel.x = clamp01(snapped.x);
      sel.y = clamp01(snapped.y);
    } else if (mode === 'rotate') {
      const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
      if (!b) return;
      const angleNow = Math.atan2(pt.y - b.anchorY, pt.x - b.anchorX);
      const angleStart = Math.atan2(start.py - b.anchorY, start.px - b.anchorX);
      sel.rotation = start.rotation + ((angleNow - angleStart) * 180) / Math.PI;
    } else if (mode === 'size') {
      const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
      if (!b) return;
      const dist = Math.hypot(pt.x - b.anchorX, pt.y - b.anchorY);
      // fontSize is px at the 360p reference: undo the output scale.
      const scale = canvas.height / 360;
      sel.fontSize = Math.max(4, (start.fontPx * dist) / start.dist / scale);
    }
    ev.preventDefault();
  });

  const endDrag = (): void => {
    if (mode !== null) {
      mode = null;
      clearOverlaySnap();
      commitHistory();
      // The panel's number fields show stale x/y/size after a canvas drag —
      // the same notification the panel already re-renders on.
      window.dispatchEvent(new CustomEvent('editor-overlay-selected'));
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Keyboard: Escape deselects; Delete/Backspace removes the selected
  // overlay — but ONLY when no timeline segment is selected (the existing
  // segment Delete keeps priority; its handler no-ops in that case too).
  window.addEventListener('keydown', (ev) => {
    const t = ev.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (ev.key === 'Escape' && editor.selectedOverlay) {
      deselectOverlay();
    } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && editor.selectedOverlay && !editor.selected) {
      const overlays = editor.edl?.overlays;
      if (!overlays) return;
      const at = overlays.indexOf(editor.selectedOverlay);
      if (at >= 0) {
        overlays.splice(at, 1);
        deselectOverlay();
        editor.rebuild(true);
        commitHistory();
      }
      ev.preventDefault();
    }
  });
}

/** Draws the selected overlay's frame + handles. Called from the preview
 * frame loop AFTER drawOverlays — handles paint over everything. */
export function drawOverlayHandles(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  us: number,
): void {
  const sel = editor.selectedOverlay;
  if (!sel) return;
  const b = overlayBounds(sel, width, height, us, measureText);
  if (b === null) return; // not active at this time — nothing to grab
  const { rotate, size } = handlePoints(b);
  ctx.save();
  // Frame: rotate around the anchor so it hugs the text at any rotation.
  ctx.translate(b.anchorX, b.anchorY);
  ctx.rotate((b.rotation * Math.PI) / 180);
  ctx.strokeStyle = '#4da3ff';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(b.left - b.anchorX, b.top - b.anchorY, b.width, b.height);
  ctx.setLineDash([]);
  // Rotation arm + knob.
  ctx.beginPath();
  ctx.moveTo(b.left - b.anchorX + b.width, 0);
  ctx.lineTo(rotate.x - b.anchorX, rotate.y - b.anchorY);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rotate.x - b.anchorX, rotate.y - b.anchorY, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#4da3ff';
  ctx.fill();
  // Size handle: corner square.
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#4da3ff';
  ctx.fillRect(size.x - b.anchorX - 4, size.y - b.anchorY - 4, 8, 8);
  ctx.strokeRect(size.x - b.anchorX - 4, size.y - b.anchorY - 4, 8, 8);
  // Line-height hint marker (bottom edge = where the next line would sit).
  ctx.restore();
  // Drag-snap guides (editor-qol_20261001 phase 4): paint over everything.
  drawSnapGuides(ctx, height, width);
}

/** The playhead position — NEVER clock.tick(), which advances playback. */
function currentUs(): number {
  return editor.clock ? editor.clock.position : 0;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}
