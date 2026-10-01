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

// src/index.ts
function probeSpanUs(chunks) {
  let min = Infinity;
  let max = -Infinity;
  for (const c of chunks ?? []) {
    if (c.type === 255) continue;
    if (c.timestamp < min) min = c.timestamp;
    if (c.timestamp > max) max = c.timestamp;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return 0;
  return Math.max(0, max - min);
}
function probeT0Us(chunks) {
  let min = Infinity;
  for (const c of chunks ?? []) {
    if (c.type === 255) continue;
    if (c.timestamp < min) min = c.timestamp;
  }
  return Number.isFinite(min) ? min : 0;
}
function chunkIndexAt(chunks, us, t0Us = 0) {
  let hi = chunks.length - 1;
  if (hi >= 0 && chunks[hi].type === 255) hi--;
  let lo = 0;
  let best = 0;
  while (lo <= hi) {
    const mid = lo + hi >> 1;
    if (chunks[mid].timestamp - t0Us <= us) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

// test/duration.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var END = 255;
var AUDIO = 16;
var uptimeChunks = [
  { timestamp: 3e8, type: 1 },
  { timestamp: 300066667, type: 2 },
  { timestamp: 300133333, type: 2 },
  { timestamp: 3003e5, type: 1 },
  { timestamp: 0, type: END }
];
var zeroChunks = [
  { timestamp: 0, type: 1 },
  { timestamp: 33333, type: 2 },
  { timestamp: 66667, type: 1 },
  { timestamp: 0, type: END }
];
async function main() {
  console.log("@qord/editor duration normalization tests");
  check(
    probeSpanUs(uptimeChunks) === 3e5,
    `uptime span is the real 300,000 \xB5s (got ${probeSpanUs(uptimeChunks)})`
  );
  check(
    probeSpanUs(zeroChunks) === 66667,
    `zero-based span unchanged (got ${probeSpanUs(zeroChunks)})`
  );
  check(probeSpanUs(null) === 0 && probeSpanUs([]) === 0, "null/empty index \u2192 0 \xB5s");
  check(probeSpanUs([{ timestamp: 5, type: END }]) === 0, "END-only index \u2192 0 \xB5s");
  check(
    probeSpanUs([{ timestamp: 3e8, type: AUDIO }]) === 0,
    "single-chunk index \u2192 0 \xB5s span (a point, not a duration)"
  );
  check(probeT0Us(uptimeChunks) === 3e8, `uptime t0 = 300,000,000 \xB5s (got ${probeT0Us(uptimeChunks)})`);
  check(probeT0Us(zeroChunks) === 0, "zero-based t0 = 0");
  check(probeT0Us(null) === 0 && probeT0Us([]) === 0, "null/empty \u2192 t0 0");
  {
    check(chunkIndexAt(zeroChunks, 0) === 0, "zero-based t=0 \u2192 first chunk");
    check(chunkIndexAt(zeroChunks, 4e4) === 1, "zero-based t=40ms \u2192 second chunk");
    check(chunkIndexAt(zeroChunks, 1e6) === 2, "zero-based past-end \u2192 last MEDIA chunk");
    check(
      chunkIndexAt(uptimeChunks, 0, probeT0Us(uptimeChunks)) === 0,
      "uptime t=0 \u2192 first media chunk"
    );
    check(
      chunkIndexAt(uptimeChunks, 1e5, 3e8) === 1,
      "uptime t=100ms \u2192 second chunk (rel 66,667 \u2264 100,000 < 133,333)"
    );
    check(
      chunkIndexAt(uptimeChunks, 15e4, 3e8) === 2,
      "uptime t=150ms \u2192 third chunk"
    );
    check(
      chunkIndexAt(uptimeChunks, 1e7, 3e8) === 3,
      "uptime past-end \u2192 last MEDIA chunk (END terminator excluded)"
    );
    check(chunkIndexAt(uptimeChunks, -5, 3e8) === 0, "before-start clamps to first");
  }
  {
    const chunks = [{ timestamp: 15e5, type: 1 }, { timestamp: 25e5, type: 2 }, { timestamp: 0, type: END }];
    check(
      probeSpanUs(chunks) === 1e6 && probeT0Us(chunks) === 15e5,
      "\xB5s arithmetic: 2.5s \u2212 1.5s = exactly 1,000,000 \xB5s"
    );
  }
  console.log(failures === 0 ? "DURATION TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
