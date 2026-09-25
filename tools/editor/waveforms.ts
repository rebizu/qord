/**
 * Editor waveforms (editor-polish_20260925 phase 4): zoom-aware min/max
 * envelopes on audio-lane segment blocks, computed from the already-decoded
 * PCM (computePeaks) with a cache keyed by source + trim + width.
 */
import { computePeaks } from '@qord/editor';
import { type AudioTrack, sourceKeyOf } from './sources';
import type { EditSegment } from '@qord/editor';
import { editor } from './state';

interface CacheEntry {
  min: Float32Array;
  max: Float32Array;
}
/** peaks cache: sourceKey:from:to:buckets → buckets. Bounded LRU-lite. */
const peaksCache = new Map<string, CacheEntry>();
const PEAKS_CACHE_MAX = 400;

/** In-flight chunked computations, so repeated renders await one job. */
const computing = new Map<string, Promise<CacheEntry>>();

function cachedPeaks(sourceKey: string, from: number, to: number, buckets: number, samples: Float32Array<ArrayBuffer>): CacheEntry | null {
  const key = `${sourceKey}:${from}:${to}:${buckets}`;
  const hit = peaksCache.get(key);
  if (hit) return hit;
  const inFlight = computing.get(key);
  if (inFlight) return null; // repaint on a later renderTimeline pass
  // Short trims compute synchronously — instant paint, sub-ms cost.
  if (to - from <= CHUNK) {
    const entry = computePeaks(samples, from, to, buckets);
    peaksCache.set(key, entry);
    if (peaksCache.size > PEAKS_CACHE_MAX) {
      peaksCache.delete(peaksCache.keys().next().value!);
    }
    return entry;
  }
  const job = computeChunked(samples, from, to, buckets).then((entry) => {
    peaksCache.set(key, entry);
    if (peaksCache.size > PEAKS_CACHE_MAX) {
      peaksCache.delete(peaksCache.keys().next().value!);
    }
    computing.delete(key);
    return entry;
  });
  computing.set(key, job);
  return null;
}

/** Buckets a long trim in slices across microtasks so the first paint
 * never blocks the DOM build for tens of ms. */
const CHUNK = 2_000_000;
async function computeChunked(samples: Float32Array<ArrayBuffer>, from: number, to: number, buckets: number): Promise<CacheEntry> {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  for (let s = from; s < to; s += CHUNK) {
    const part = computePeaks(samples, s, Math.min(to, s + CHUNK), buckets);
    for (let b = 0; b < buckets; b++) {
      min[b] = Math.min(min[b], part.min[b]!);
      max[b] = Math.max(max[b], part.max[b]!);
    }
    if (s + CHUNK < to) await Promise.resolve(); // yield between slices
  }
  return { min, max };
}

/** Appends a waveform canvas inside an audio segment block. The block is
 * sized by the caller (percentage of the inner track), so the pixel width
 * comes from the inner track's current client width. */
export function attachWaveform(block: HTMLElement, seg: EditSegment, track: AudioTrack, duration: number): void {
  const innerWidth = editor.tracksInner?.clientWidth ?? 0;
  if (innerWidth <= 0) return;
  const pxWidth = Math.max(1, Math.round(((seg.toUs - seg.fromUs) / duration) * innerWidth));
  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = 40;
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;opacity:0.55;';
  block.appendChild(canvas);

  const sourceKey = sourceKeyOf(seg.source);
  const fromSample = Math.floor((seg.fromUs / 1e6) * track.rate);
  const toSample = Math.min(Math.floor((seg.toUs / 1e6) * track.rate), track.samples.length);
  const entry = cachedPeaks(sourceKey, fromSample, toSample, pxWidth, track.samples);
  const ctx = canvas.getContext('2d')!;
  const h = canvas.height;
  ctx.clearRect(0, 0, pxWidth, h);
  if (entry === null) return; // chunked compute in flight — next render paints
  drawWave(ctx, entry, pxWidth, h);
}

export function drawWave(ctx: CanvasRenderingContext2D, entry: CacheEntry, pxWidth: number, h: number): void {
  ctx.clearRect(0, 0, pxWidth, h);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  const mid = h / 2;
  for (let x = 0; x < pxWidth; x++) {
    const lo = Math.max(-1, entry.min[x]!);
    const hi = Math.min(1, entry.max[x]!);
    const top = mid - hi * (mid - 2);
    const bottom = mid - lo * (mid - 2);
    ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
  }
}
