/**
 * Waveform peaks (editor-polish_20260925): the pure bucketization that
 * turns decoded PCM into a min/max envelope for timeline drawing. Peaks
 * are computed over a sub-range [fromSample, toSample) so segment trims
 * render without copying the source buffer.
 */

export interface WaveformPeaks {
  min: Float32Array;
  max: Float32Array;
}

/** Buckets `samples[fromSample, toSample)` into `buckets` min/max pairs.
 * Empty or degenerate ranges yield zeroed buckets; more buckets than
 * samples leaves empty buckets zeroed. */
export function computePeaks(
  samples: Float32Array,
  fromSample: number,
  toSample: number,
  buckets: number,
): WaveformPeaks {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  if (buckets <= 0 || toSample <= fromSample) return { min, max };
  const span = toSample - fromSample;
  for (let b = 0; b < buckets; b++) {
    const start = fromSample + Math.floor((b * span) / buckets);
    const end = fromSample + Math.floor(((b + 1) * span) / buckets);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = start; i < end; i++) {
      const v = samples[i]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo === Infinity ? 0 : lo;
    max[b] = hi === -Infinity ? 0 : hi;
  }
  return { min, max };
}

/** RMS over a sub-range — the playback level-meter primitive. */
export function rmsWindow(
  samples: Float32Array,
  fromSample: number,
  toSample: number,
): number {
  const start = Math.max(0, fromSample);
  const end = Math.min(samples.length, toSample);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    const v = samples[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / (end - start));
}
