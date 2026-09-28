"use strict";

// src/export.ts
var QOV_END_MARKER = new Uint8Array([
  255,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0
]);

// src/peaks.ts
function computePeaks(samples, fromSample, toSample, buckets) {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  if (buckets <= 0 || toSample <= fromSample) return { min, max };
  const span = toSample - fromSample;
  for (let b = 0; b < buckets; b++) {
    const start = fromSample + Math.floor(b * span / buckets);
    const end = fromSample + Math.floor((b + 1) * span / buckets);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo === Infinity ? 0 : lo;
    max[b] = hi === -Infinity ? 0 : hi;
  }
  return { min, max };
}
function rmsWindow(samples, fromSample, toSample) {
  const start = Math.max(0, fromSample);
  const end = Math.min(samples.length, toSample);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / (end - start));
}

// test/peaks.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function main() {
  console.log("@qord/editor waveform peaks:");
  const dc = new Float32Array(16e3).fill(0.5);
  const dcPeaks = computePeaks(dc, 0, dc.length, 16);
  check(dcPeaks.min.length === 16 && dcPeaks.max.length === 16, "bucket count matches request");
  check(
    dcPeaks.min.every((v) => v === 0.5) && dcPeaks.max.every((v) => v === 0.5),
    "constant signal gives min === max in every bucket"
  );
  const sine = new Float32Array(48e3);
  for (let i = 0; i < sine.length; i++) sine[i] = Math.sin(i / 48e3 * 440 * Math.PI * 2);
  const sinePeaks = computePeaks(sine, 0, sine.length, 100);
  check(sinePeaks.max.every((v) => v > 0.99), "sine max reaches ~1 in every bucket");
  check(sinePeaks.min.every((v) => v < -0.99), "sine min reaches ~-1 in every bucket");
  const ramp = new Float32Array(1e3);
  for (let i = 0; i < ramp.length; i++) ramp[i] = i / 999;
  const sub = computePeaks(ramp, 500, 1e3, 1);
  check(
    sub.min.length === 1 && sub.min[0] >= 0.499 && sub.min[0] <= 0.501,
    `sub-range starts at fromSample (min ${sub.min[0]})`
  );
  check(sub.max[0] === 1, "sub-range ends at toSample");
  const tiny = new Float32Array([0.1, -0.9, 0.3]);
  const sparse = computePeaks(tiny, 0, 3, 6);
  check(sparse.min.length === 6, "overspecified buckets still allocate");
  check(sparse.max[0] === 0 && sparse.min[0] === 0, "empty buckets are zeroed");
  check(
    sparse.max[1] === sparse.min[1] && Math.abs(sparse.max[1] - 0.1) < 1e-6,
    "single-sample bucket has min === max (0.1)"
  );
  check(
    sparse.max[3] === sparse.min[3] && Math.abs(sparse.max[3] + 0.9) < 1e-6,
    "negative sample bucket has min === max (-0.9)"
  );
  const silence = computePeaks(new Float32Array(8e3), 0, 8e3, 8);
  check(silence.min.every((v) => v === 0) && silence.max.every((v) => v === 0), "silence is all zeros");
  const empty = computePeaks(tiny, 2, 2, 4);
  check(empty.min.length === 4 && empty.max.every((v) => v === 0), "empty range yields zeroed buckets");
  const half = new Float32Array(16e3).fill(0.5);
  check(Math.abs(rmsWindow(half, 0, 16e3) - 0.5) < 1e-6, "RMS of a 0.5 constant is 0.5");
  check(rmsWindow(half, 8e3, 16e3) === 0.5, "RMS respects the sub-range");
  check(rmsWindow(half, 15e3, 99e3) === 0.5, "RMS clamps toSample to the buffer length");
  check(rmsWindow(new Float32Array(100), 0, 100) === 0, "silence RMS is 0");
  check(rmsWindow(new Float32Array(0), 0, 10) === 0, "empty buffer RMS is 0");
  console.log(failures === 0 ? "PEAKS TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
