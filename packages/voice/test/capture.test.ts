// Capture-mode core tests (wasm-encoder_20261008 Phase 4): the mode catalog,
// constraint derivation (ideal-not-exact), camera rung topology, and the
// encode-time adaptive selector (rolling window, drop/climb hysteresis,
// min-dwell, honest badge).
import {
  CAPTURE_BUDGET_MS,
  CAPTURE_SPECS,
  EncodeTimeAdapter,
  cameraRungs,
  captureConstraints,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

console.log('capture specs and budgets:');
check(CAPTURE_SPECS['240p15'].width === 320 && CAPTURE_SPECS['240p15'].fps === 15, '240p15 = 320×240@15');
check(CAPTURE_SPECS['240p30'].fps === 30, '240p30 = 320×240@30');
check(CAPTURE_SPECS['480p15'].width === 640 && CAPTURE_SPECS['480p15'].height === 480, '480p15 = 640×480');
check(Math.abs(CAPTURE_BUDGET_MS['240p30'] - 33.33) < 0.01, '240p30 budget ≈ 33.3ms');
check(Math.abs(CAPTURE_BUDGET_MS['480p15'] - 66.67) < 0.01, '480p15 budget ≈ 66.7ms');

console.log('constraints are ideal-not-exact (the Safari lesson):');
for (const mode of ['240p15', '240p30', '480p15'] as const) {
  const c = captureConstraints(mode);
  const spec = CAPTURE_SPECS[mode];
  check(
    (c.width as { ideal: number }).ideal === spec.width &&
      (c.height as { ideal: number }).ideal === spec.height &&
      (c.frameRate as { ideal: number }).ideal === spec.fps &&
      !('exact' in c.width) &&
      !('exact' in c.frameRate),
    `${mode}: ideal width/height/frameRate, no exact`,
  );
}
check(captureConstraints('adaptive').frameRate.ideal === 15, 'adaptive starts at the 240p15 spec');

console.log('camera rung topology:');
check(JSON.stringify(cameraRungs('240p15', false)) === '[1,2]', '240p15 non-survival → [1,2] (today\'s topology)');
check(JSON.stringify(cameraRungs('240p30', false)) === '[1,2]', '240p30 non-survival → [1,2]');
check(JSON.stringify(cameraRungs('480p15', false)) === '[3,1,2]', '480p15 non-survival → [3,1,2]');
check(JSON.stringify(cameraRungs('adaptive', false)) === '[1,2]', 'adaptive starts at [1,2] (spec = 240p15)');
check(JSON.stringify(cameraRungs('480p15', true)) === '[2]', 'survival → [2] regardless of mode (untouched)');
check(JSON.stringify(cameraRungs('240p15', true)) === '[2]', 'survival 240p → [2]');

console.log('encode-time adapter:');
// Fixed modes never move on their own — enforced by the caller (only
// 'adaptive' constructs an adapter); the adapter itself starts at 240p15.
{
  const a = new EncodeTimeAdapter();
  check(a.current() === '240p15', 'adapter starts at 240p15');
  check(a.badge() === 'adaptive · 320×240@15', 'badge states the honest capture');
}

// Rolling window: fewer than windowSize feeds never switch (warm-up).
{
  const a = new EncodeTimeAdapter({ windowSize: 4, minDwellMs: 0 });
  for (let i = 0; i < 3; i++) a.feed(1000, i * 100);
  check(a.current() === '240p15', 'warm-up feeds never switch');
}

// Drop: 240p15 is the floor — climb to 240p30 first, then sustained
// over-240p30-budget encodes (25 > 0.7×33.3) drop back down.
{
  const a = new EncodeTimeAdapter({ windowSize: 3, minDwellMs: 0 });
  a.feed(8, 0);
  a.feed(8, 100);
  let mode = a.feed(8, 200); // climb to 240p30
  check(mode === '240p30', 'climb first for the drop test');
  a.feed(25, 300); // window reset after the switch — warm-up again
  a.feed(25, 400);
  mode = a.feed(25, 500); // window full: 25 > 0.7×33.3 → drop
  check(mode === '240p15', 'sustained over-240p30-budget drops to the 240p15 floor');
  check(a.badge() === 'adaptive · 320×240@15', 'badge follows the drop');
}

// Climb again: 240p30 with very cheap encodes → 480p15 (0.4×66.7 = 26.7).
{
  const a = new EncodeTimeAdapter({ windowSize: 3, minDwellMs: 0 });
  a.feed(5, 0);
  a.feed(5, 100);
  const mode = a.feed(5, 200); // first full window: 5 < 0.4×33.3 → climb to 240p30
  check(mode === '240p30', 'first climb lands on 240p30');
  a.feed(5, 300); // window reset — warm-up
  a.feed(5, 400);
  const mode2 = a.feed(5, 500); // 5 < 0.4×66.7 → climb to 480p15
  check(mode2 === '480p15', 'sustained cheap encodes climb to 480p15');
  check(a.badge() === 'adaptive · 640×480@15', 'badge states 640×480@15');
}

// Min dwell: after a switch, no further switch sooner than minDwellMs.
{
  const a = new EncodeTimeAdapter({ windowSize: 2, minDwellMs: 1000 });
  a.feed(8, 0);
  const climbed = a.feed(8, 500); // window full → climb to 240p30 at t=500
  check(climbed === '240p30', 'first switch ignores dwell (nothing to dampen)');
  // Over-240p30-budget feeds within the dwell must NOT switch.
  a.feed(1000, 600);
  const stuck = a.feed(1000, 1400); // t=1400 is 900ms after the switch
  check(stuck === '240p30', 'dwell suppresses switching within 1000ms of the last switch');
  const freed = a.feed(1000, 1600); // 1100ms after the switch → dwell expired
  check(freed === '240p15', 'after the dwell a sustained over-budget window drops');
}

// Topology switch helper: a mode change that moves the ladder (240p↔480p)
// is the caller's signal to rebuild the video topology (survival precedent);
// the adapter only reports modes — covered by cameraRungs diffs above.

console.log(failures === 0 ? '\nCAPTURE CORE GREEN' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
