/**
 * Editor filmstrip thumbnails (editor-polish_20260925 phase 4): video
 * segment blocks fill with evenly spaced decoded frames. Decodes are
 * serialized per source (the decoder is cursor-free but the drive is
 * cheaper monotonic), cached LRU by (source, source position, height), and
 * repaint their live canvas when they land — detached canvases are skipped.
 */
import type { EditSegment } from '@qord/editor';
import { type SourceMedia, frameIndexAt, sameSource, sourceKeyOf } from './sources';
import { editor } from './state';

const THUMB_W = 48;

interface CacheEntry {
  canvas: HTMLCanvasElement | null; // null while decoding
}
const cache = new Map<string, CacheEntry>();
const CACHE_MAX = 300;
const pending = new Map<string, Promise<unknown>>();

function cachePut(key: string, entry: CacheEntry): void {
  cache.set(key, entry);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value!;
    cache.delete(oldest);
  }
}

/** Builds a cover-fit canvas for one decoded frame (shared by the
 * filmstrip fill and the hover-scrub tooltip). */
function coverFitCanvas(
  frame: { pixels: Uint8ClampedArray },
  outW: number,
  outH: number,
  headerWidth: number,
  headerHeight: number,
): HTMLCanvasElement {
  const thumb = document.createElement('canvas');
  thumb.width = outW;
  thumb.height = outH;
  const tctx = thumb.getContext('2d')!;
  const scale = Math.max(outW / headerWidth, outH / headerHeight);
  const dw = headerWidth * scale;
  const dh = headerHeight * scale;
  const tmp = new OffscreenCanvas(headerWidth, headerHeight);
  const t = tmp.getContext('2d') as OffscreenCanvasRenderingContext2D;
  t.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), headerWidth, headerHeight), 0, 0);
  tctx.drawImage(tmp as unknown as CanvasImageSource, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
  return thumb;
}

/** Decodes one frame at an ARBITRARY source position (editor-qol_20261001
 * hover-scrubbing): the filmstrip pipeline's per-source serialization and
 * LRU cache, outside any paint path. `sourceKey` namespaces the cache and
 * the per-source decode chain (sourceKeyOf(seg.source)). The scrub gate
 * keeps at most one of these in flight. */
export async function decodeFrameCanvas(
  media: SourceMedia,
  sourceKey: string,
  sourceUs: number,
  outW: number,
  outH: number,
): Promise<HTMLCanvasElement | null> {
  const stats = media.decoder.getFileStats();
  if (!stats) return null;
  const key = `${sourceKey}:scrub:${sourceUs}:${outW}x${outH}`;
  const hit = cache.get(key);
  if (hit?.canvas) return hit.canvas;
  const target = frameIndexAt(stats, sourceUs, media.t0Us);
  const job = (async () => {
    const prev = pending.get(sourceKey) ?? Promise.resolve();
    await prev;
    const frame = await media.decoder.decodeFrame(target);
    if (!frame) return null;
    const header = media.decoder.getHeader();
    const thumb = coverFitCanvas(frame, outW, outH, header?.width ?? 160, header?.height ?? 120);
    cachePut(key, { canvas: thumb });
    return thumb;
  })();
  const tracked = job.finally(() => {
    if (pending.get(sourceKey) === tracked) pending.delete(sourceKey);
  });
  pending.set(sourceKey, tracked);
  return tracked;
}

/** Appends a filmstrip canvas inside a video segment block and starts the
 * async fill. Re-renders reuse the cache — only new (source, position)
 * pairs decode. */
export function attachThumbnails(block: HTMLElement, seg: EditSegment, media: SourceMedia, duration: number): void {
  const innerWidth = editor.tracksInner?.clientWidth ?? 0;
  if (innerWidth <= 0) return;
  const pxWidth = Math.max(1, Math.round(((seg.toUs - seg.fromUs) / duration) * innerWidth));
  const thumbH = 42;
  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = thumbH;
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';
  block.appendChild(canvas);

  const sourceKey = sourceKeyOf(seg.source);
  const stats = media.decoder.getFileStats();
  if (!stats) return;
  const count = Math.ceil(pxWidth / THUMB_W);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#101216';
  ctx.fillRect(0, 0, pxWidth, thumbH);

  for (let i = 0; i < count; i++) {
    const frac = (i + 0.5) / count;
    const sourceUs = seg.fromUs + Math.round(frac * (seg.toUs - seg.fromUs));
    const key = `${sourceKey}:${sourceUs}:${thumbH}`;
    const hit = cache.get(key);
    if (hit?.canvas) {
      ctx.drawImage(hit.canvas, i * THUMB_W, 0);
      continue;
    }
    if (hit) continue; // decoding — this canvas repaints when it lands
    cachePut(key, { canvas: null });
    const target = frameIndexAt(stats, sourceUs, media.t0Us);
    const job = (async () => {
      const prev = pending.get(sourceKey) ?? Promise.resolve();
      await prev;
      const frame = await media.decoder.decodeFrame(target);
      if (!frame) return;
      const header = media.decoder.getHeader();
      const thumb = coverFitCanvas(frame, THUMB_W, thumbH, header?.width ?? 160, header?.height ?? 120);
      cachePut(key, { canvas: thumb });
      // Repaint the cell on every live canvas showing this key.
      if (canvas.isConnected) {
        ctx.drawImage(thumb, i * THUMB_W, 0);
      }
    })();
    pending.set(sourceKey, job.finally(() => {
      if (pending.get(sourceKey) === job) pending.delete(sourceKey);
    }));
  }
}
