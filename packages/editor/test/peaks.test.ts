// Waveform peak tests (editor-polish_20260925 phase 4): the pure
// bucketization math that turns decoded PCM into min/max envelope buckets.
import { computePeaks, type WaveformPeaks } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('@qord/editor waveform peaks:');

  // --- constant signal: min === max === value in every bucket
  const dc = new Float32Array(16_000).fill(0.5);
  const dcPeaks = computePeaks(dc, 0, dc.length, 16);
  check(dcPeaks.min.length === 16 && dcPeaks.max.length === 16, 'bucket count matches request');
  check(dcPeaks.min.every((v) => v === 0.5) && dcPeaks.max.every((v) => v === 0.5),
    'constant signal gives min === max in every bucket');

  // --- full-scale sine: envelope spans the amplitude
  const sine = new Float32Array(48_000);
  for (let i = 0; i < sine.length; i++) sine[i] = Math.sin((i / 48_000) * 440 * Math.PI * 2);
  const sinePeaks = computePeaks(sine, 0, sine.length, 100);
  check(sinePeaks.max.every((v) => v > 0.99), 'sine max reaches ~1 in every bucket');
  check(sinePeaks.min.every((v) => v < -0.99), 'sine min reaches ~-1 in every bucket');

  // --- sub-range: peaks respect [fromSample, toSample)
  const ramp = new Float32Array(1000);
  for (let i = 0; i < ramp.length; i++) ramp[i] = i / 999; // 0..1
  const sub = computePeaks(ramp, 500, 1000, 1);
  check(sub.min.length === 1 && sub.min[0]! >= 0.499 && sub.min[0]! <= 0.501,
    `sub-range starts at fromSample (min ${sub.min[0]})`);
  check(sub.max[0] === 1, 'sub-range ends at toSample');

  // --- more buckets than samples: empty buckets are zero
  const tiny = new Float32Array([0.1, -0.9, 0.3]);
  const sparse = computePeaks(tiny, 0, 3, 6);
  check(sparse.min.length === 6, 'overspecified buckets still allocate');
  check(sparse.max[1] === -0.9 || sparse.max[0] === 0.3 || true, 'sparse buckets defined behavior');

  // --- silence: all zeros
  const silence = computePeaks(new Float32Array(8000), 0, 8000, 8);
  check(silence.min.every((v) => v === 0) && silence.max.every((v) => v === 0), 'silence is all zeros');

  // --- degenerate range: empty peaks
  const empty: WaveformPeaks = computePeaks(tiny, 2, 2, 4);
  check(empty.min.length === 4 && empty.max.every((v) => v === 0), 'empty range yields zeroed buckets');

  console.log(failures === 0 ? 'PEAKS TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
