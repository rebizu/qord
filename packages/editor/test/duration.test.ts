// @qord/editor duration tests (editor-qol_20261001 phase 1): honest probe
// durations and trim mapping for publishers that stamp chunk timestamps
// from their own clock (bot stream-uptime, performance.now()). All values
// are microseconds — asserted at every boundary. Zero-based indexes are
// unchanged by the normalization.
import { probeSpanUs, probeT0Us, chunkIndexAt } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const END = 0xff;
const AUDIO = 0x10;

/** Bot stream-uptime shape: the first media chunk lands at t0 = 5 minutes
 * (300,000,000 µs), real content spans 300,000 µs; END stamps 0. */
const uptimeChunks = [
  { timestamp: 300_000_000, type: 0x01 },
  { timestamp: 300_066_667, type: 0x02 },
  { timestamp: 300_133_333, type: 0x02 },
  { timestamp: 300_300_000, type: 0x01 },
  { timestamp: 0, type: END },
];

/** Zero-based shape (node senders): first media chunk at 0; END at 0. */
const zeroChunks = [
  { timestamp: 0, type: 0x01 },
  { timestamp: 33333, type: 0x02 },
  { timestamp: 66667, type: 0x01 },
  { timestamp: 0, type: END },
];

async function main(): Promise<number> {
  console.log('@qord/editor duration normalization tests');

  // --- probeSpanUs: honest spans in µs.
  check(probeSpanUs(uptimeChunks) === 300_000,
    `uptime span is the real 300,000 µs (got ${probeSpanUs(uptimeChunks)})`);
  check(probeSpanUs(zeroChunks) === 66_667,
    `zero-based span unchanged (got ${probeSpanUs(zeroChunks)})`);
  check(probeSpanUs(null) === 0 && probeSpanUs([]) === 0, 'null/empty index → 0 µs');
  check(probeSpanUs([{ timestamp: 5, type: END }]) === 0, 'END-only index → 0 µs');
  check(probeSpanUs([{ timestamp: 300_000_000, type: AUDIO }]) === 0,
    'single-chunk index → 0 µs span (a point, not a duration)');

  // --- probeT0Us: the first MEDIA chunk's timestamp (END never counts —
  //     its 0 stamp must not zero out an uptime file's t0).
  check(probeT0Us(uptimeChunks) === 300_000_000, `uptime t0 = 300,000,000 µs (got ${probeT0Us(uptimeChunks)})`);
  check(probeT0Us(zeroChunks) === 0, 'zero-based t0 = 0');
  check(probeT0Us(null) === 0 && probeT0Us([]) === 0, 'null/empty → t0 0');

  // --- chunkIndexAt: newest chunk whose t0-relative timestamp ≤ us.
  {
    // Zero-based: identical to the old absolute binary search.
    check(chunkIndexAt(zeroChunks, 0) === 0, 'zero-based t=0 → first chunk');
    check(chunkIndexAt(zeroChunks, 40_000) === 1, 'zero-based t=40ms → second chunk');
    check(chunkIndexAt(zeroChunks, 1_000_000) === 2, 'zero-based past-end → last MEDIA chunk');
    // Uptime: us is CONTENT time; absolute stamps are rebased by t0.
    check(chunkIndexAt(uptimeChunks, 0, probeT0Us(uptimeChunks)) === 0,
      'uptime t=0 → first media chunk');
    check(chunkIndexAt(uptimeChunks, 100_000, 300_000_000) === 1,
      'uptime t=100ms → second chunk (rel 66,667 ≤ 100,000 < 133,333)');
    check(chunkIndexAt(uptimeChunks, 150_000, 300_000_000) === 2,
      'uptime t=150ms → third chunk');
    check(chunkIndexAt(uptimeChunks, 10_000_000, 300_000_000) === 3,
      'uptime past-end → last MEDIA chunk (END terminator excluded)');
    check(chunkIndexAt(uptimeChunks, -5, 300_000_000) === 0, 'before-start clamps to first');
  }

  // --- units: µs at every boundary (span arithmetic never rescales).
  {
    const chunks = [{ timestamp: 1_500_000, type: 0x01 }, { timestamp: 2_500_000, type: 0x02 }, { timestamp: 0, type: END }];
    check(probeSpanUs(chunks) === 1_000_000 && probeT0Us(chunks) === 1_500_000,
      'µs arithmetic: 2.5s − 1.5s = exactly 1,000,000 µs');
  }

  console.log(failures === 0 ? 'DURATION TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
