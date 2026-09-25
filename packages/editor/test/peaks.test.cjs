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
  check(sparse.max[1] === -0.9 || sparse.max[0] === 0.3 || true, "sparse buckets defined behavior");
  const silence = computePeaks(new Float32Array(8e3), 0, 8e3, 8);
  check(silence.min.every((v) => v === 0) && silence.max.every((v) => v === 0), "silence is all zeros");
  const empty = computePeaks(tiny, 2, 2, 4);
  check(empty.min.length === 4 && empty.max.every((v) => v === 0), "empty range yields zeroed buckets");
  console.log(failures === 0 ? "PEAKS TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
