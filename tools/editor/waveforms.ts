/**
 * Editor waveforms (editor-polish_20260925 phase 4): zoom-aware min/max
 * envelopes on audio-lane segment blocks, computed from the already-decoded
 * PCM (computePeaks) with a cache keyed by source + trim + width.
 */
import { computePeaks } from '@qord/editor';
import { type AudioTrack, sameSource, sourceKeyOf } from './sources';
import type { EditSegment } from '@qord/editor';
import { editor } from './state';

interface CacheEntry {
  min: Float32Array;
  max: Float32Array;
}
/** peaks cache: sourceKey:from:to:buckets → buckets. Bounded LRU-lite. */
const peaksCache = new Map<string, CacheEntry>();
const PEAKS_CACHE_MAX = 400;

function cachedPeaks(sourceKey: string, from: number, to: number, buckets: number, samples: Float32Array<ArrayBuffer>): CacheEntry {
  const key = `${sourceKey}:${from}:${to}:${buckets}`;
  const hit = peaksCache.get(key);
  if (hit) return hit;
  const entry = computePeaks(samples, from, to, buckets);
  peaksCache.set(key, entry);
  if (peaksCache.size > PEAKS_CACHE_MAX) {
    peaksCache.delete(peaksCache.keys().next().value!);
  }
  return entry;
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

  const media = editor.catalog.find((c) => sameSource(c.source, seg.source));
  const sourceKey = sourceKeyOf(seg.source);
  const fromSample = Math.floor((seg.fromUs / 1e6) * track.rate);
  const toSample = Math.min(Math.floor((seg.toUs / 1e6) * track.rate), track.samples.length);
  const entry = cachedPeaks(sourceKey, fromSample, toSample, pxWidth, track.samples);
  void media;

  const ctx = canvas.getContext('2d')!;
  const h = canvas.height;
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
