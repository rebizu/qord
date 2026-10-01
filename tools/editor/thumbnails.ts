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
const pending = new Map<string, Promise<void>>();

function cachePut(key: string, entry: CacheEntry): void {
  cache.set(key, entry);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value!;
    cache.delete(oldest);
  }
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
      const thumb = document.createElement('canvas');
      thumb.width = THUMB_W;
      thumb.height = thumbH;
      const tctx = thumb.getContext('2d')!;
      // Cover-fit the source frame into the thumb cell.
      const header = media.decoder.getHeader();
      const fw = header?.width ?? 160;
      const fh = header?.height ?? 120;
      const scale = Math.max(THUMB_W / fw, thumbH / fh);
      const dw = fw * scale;
      const dh = fh * scale;
      const tmp = new OffscreenCanvas(fw, fh);
      const t = tmp.getContext('2d') as OffscreenCanvasRenderingContext2D;
      t.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), fw, fh), 0, 0);
      tctx.drawImage(tmp as unknown as CanvasImageSource, (THUMB_W - dw) / 2, (thumbH - dh) / 2, dw, dh);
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
