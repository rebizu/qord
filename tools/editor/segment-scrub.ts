/**
 * Editor filmstrip hover-scrubbing (editor-qol_20261001 phase 2): hovering
 * a video segment block previews the frame at the pointer. A floating
 * tooltip canvas paints frames decoded through the filmstrip pipeline
 * (decodeFrameCanvas — serialized per source, LRU-cached, never in the
 * paint path); the node-tested gate (@qord/editor createScrubGate) keeps
 * at most one decode in flight and throttles starts to ~10/s. Hides on
 * pointer leave and while the segment (or anything on the timeline) is
 * being dragged. page.ts is untouched — timeline.ts wires blocks here.
 */
import { createScrubGate, scrubSourceUs, type EditSegment } from '@qord/editor';
import { type SourceMedia, sourceKeyOf } from './sources';
import { decodeFrameCanvas } from './thumbnails';

const TOOLTIP_W = 192;
const TOOLTIP_H = 108;

let tooltip: HTMLCanvasElement | null = null;
let tooltipTime: HTMLSpanElement | null = null;
let tooltipBox: HTMLDivElement | null = null;

/** The floating preview: one element reused across blocks. */
function ensureTooltip(): HTMLDivElement {
  if (tooltipBox) return tooltipBox;
  const box = document.createElement('div');
  box.id = 'scrub-tooltip';
  box.style.cssText = [
    'position:fixed', 'z-index:60', 'pointer-events:none',
    'display:none', 'flex-direction:column', 'align-items:center', 'gap:2px',
    'background:rgba(7,10,16,0.92)', 'border:1px solid #2a3847',
    'border-radius:8px', 'padding:6px',
    'box-shadow:0 10px 30px rgba(0,0,0,0.55)',
  ].join(';');
  const canvas = document.createElement('canvas');
  canvas.width = TOOLTIP_W;
  canvas.height = TOOLTIP_H;
  canvas.style.cssText = 'border-radius:5px;background:#000;max-width:none;';
  const label = document.createElement('span');
  label.style.cssText = 'font:10px ui-monospace,monospace;color:#9fb2c9;font-variant-numeric:tabular-nums;';
  box.append(canvas, label);
  document.body.appendChild(box);
  tooltipBox = box;
  tooltip = canvas;
  tooltipTime = label;
  return box;
}

function showTooltip(x: number, y: number): void {
  const box = ensureTooltip();
  box.style.display = 'flex';
  // Keep the tooltip on-screen: right-flip near the right edge, clamp top.
  const w = TOOLTIP_W + 14;
  const flip = x + w + 16 > window.innerWidth;
  box.style.left = `${flip ? x - w - 12 : x + 16}px`;
  box.style.top = `${Math.max(8, Math.min(window.innerHeight - TOOLTIP_H - 50, y - TOOLTIP_H / 2))}px`;
}

function hideTooltip(): void {
  if (tooltipBox) tooltipBox.style.display = 'none';
}

// One gate for the whole timeline: every block shares the decode budget.
const gate = createScrubGate<{ media: SourceMedia; key: string; sourceUs: number; x: number; y: number }>({
  intervalMs: 100,
  decode: async ({ media, key, sourceUs, x, y }) => {
    const canvas = await decodeFrameCanvas(media, key, sourceUs, TOOLTIP_W, TOOLTIP_H);
    if (!canvas || !tooltipBox || tooltipBox.style.display === 'none') return;
    const ctx = tooltip!.getContext('2d')!;
    ctx.drawImage(canvas as unknown as CanvasImageSource, 0, 0);
    if (tooltipTime) tooltipTime.textContent = `${(sourceUs / 1e6).toFixed(2)} s`;
    void x;
    void y;
  },
});

/** Wires hover-scrubbing onto one video segment block. Idempotent per
 * block (renderTimeline re-runs on every mutation). */
export function attachSegmentScrub(block: HTMLElement, seg: EditSegment, media: SourceMedia): void {
  const key = sourceKeyOf(seg.source);
  let dragging = false;

  const sourceUsAt = (clientX: number): number => {
    const rect = block.getBoundingClientRect();
    const frac = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    return scrubSourceUs(seg, frac);
  };

  block.addEventListener('pointerdown', () => {
    // Segment drag begins — the preview must never fight the drag.
    dragging = true;
    gate.cancel();
    hideTooltip();
  });
  block.addEventListener('pointerup', () => { dragging = false; });
  block.addEventListener('pointerleave', () => {
    if (!dragging) {
      gate.cancel();
      hideTooltip();
    }
  });
  block.addEventListener('pointermove', (ev) => {
    if (dragging) return;
    const sourceUs = sourceUsAt(ev.clientX);
    showTooltip(ev.clientX, ev.clientY);
    gate.request({ media, key, sourceUs, x: ev.clientX, y: ev.clientY });
  });
}
