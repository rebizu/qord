"use strict";

// src/capture.ts
var CAPTURE_SPECS = {
  "240p15": { width: 320, height: 240, fps: 15, label: "320\xD7240@15" },
  "240p30": { width: 320, height: 240, fps: 30, label: "320\xD7240@30" },
  "480p15": { width: 640, height: 480, fps: 15, label: "640\xD7480@15" }
};
var CAPTURE_BUDGET_MS = {
  "240p15": 1e3 / 15,
  "240p30": 1e3 / 30,
  "480p15": 1e3 / 15
};
var COST_ORDER = ["240p15", "240p30", "480p15"];
function cameraRungs(mode, survival) {
  if (survival) return [2];
  const concrete = mode === "adaptive" ? "240p15" : mode;
  return concrete === "480p15" ? [3, 1, 2] : [1, 2];
}
function captureConstraints(mode) {
  const spec = CAPTURE_SPECS[mode === "adaptive" ? "240p15" : mode];
  return {
    width: { ideal: spec.width },
    height: { ideal: spec.height },
    frameRate: { ideal: spec.fps }
  };
}
var EncodeTimeAdapter = class {
  constructor(options = {}) {
    this.options = options;
  }
  active = "240p15";
  window = [];
  lastSwitchMs = Number.NEGATIVE_INFINITY;
  current() {
    return this.active;
  }
  /** Feeds one encode time (ms); returns the (possibly new) mode. */
  feed(encodeMs, nowMs) {
    const windowSize = this.options.windowSize ?? 30;
    const dropRatio = this.options.dropRatio ?? 0.7;
    const climbRatio = this.options.climbRatio ?? 0.4;
    const minDwellMs = this.options.minDwellMs ?? 2e3;
    this.window.push(encodeMs);
    if (this.window.length > windowSize) this.window.shift();
    if (this.window.length < windowSize) return this.active;
    const mean = this.window.reduce((a, b) => a + b, 0) / this.window.length;
    const index = COST_ORDER.indexOf(this.active);
    const budget = CAPTURE_BUDGET_MS[this.active];
    if (nowMs - this.lastSwitchMs < minDwellMs) return this.active;
    if (mean > dropRatio * budget) {
      if (index > 0) {
        this.active = COST_ORDER[index - 1];
        this.lastSwitchMs = nowMs;
        this.window = [];
      }
      return this.active;
    }
    const up = COST_ORDER[index + 1];
    if (up !== void 0 && mean < climbRatio * CAPTURE_BUDGET_MS[up]) {
      this.active = up;
      this.lastSwitchMs = nowMs;
      this.window = [];
    }
    return this.active;
  }
  /** Honest badge copy: the capture the publisher is actually running. */
  badge() {
    return `adaptive \xB7 ${CAPTURE_SPECS[this.active].label}`;
  }
};

// test/capture.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
console.log("capture specs and budgets:");
check(CAPTURE_SPECS["240p15"].width === 320 && CAPTURE_SPECS["240p15"].fps === 15, "240p15 = 320\xD7240@15");
check(CAPTURE_SPECS["240p30"].fps === 30, "240p30 = 320\xD7240@30");
check(CAPTURE_SPECS["480p15"].width === 640 && CAPTURE_SPECS["480p15"].height === 480, "480p15 = 640\xD7480");
check(Math.abs(CAPTURE_BUDGET_MS["240p30"] - 33.33) < 0.01, "240p30 budget \u2248 33.3ms");
check(Math.abs(CAPTURE_BUDGET_MS["480p15"] - 66.67) < 0.01, "480p15 budget \u2248 66.7ms");
console.log("constraints are ideal-not-exact (the Safari lesson):");
for (const mode of ["240p15", "240p30", "480p15"]) {
  const c = captureConstraints(mode);
  const spec = CAPTURE_SPECS[mode];
  check(
    c.width.ideal === spec.width && c.height.ideal === spec.height && c.frameRate.ideal === spec.fps && !("exact" in c.width) && !("exact" in c.frameRate),
    `${mode}: ideal width/height/frameRate, no exact`
  );
}
check(captureConstraints("adaptive").frameRate.ideal === 15, "adaptive starts at the 240p15 spec");
console.log("camera rung topology:");
check(JSON.stringify(cameraRungs("240p15", false)) === "[1,2]", "240p15 non-survival \u2192 [1,2] (today's topology)");
check(JSON.stringify(cameraRungs("240p30", false)) === "[1,2]", "240p30 non-survival \u2192 [1,2]");
check(JSON.stringify(cameraRungs("480p15", false)) === "[3,1,2]", "480p15 non-survival \u2192 [3,1,2]");
check(JSON.stringify(cameraRungs("adaptive", false)) === "[1,2]", "adaptive starts at [1,2] (spec = 240p15)");
check(JSON.stringify(cameraRungs("480p15", true)) === "[2]", "survival \u2192 [2] regardless of mode (untouched)");
check(JSON.stringify(cameraRungs("240p15", true)) === "[2]", "survival 240p \u2192 [2]");
console.log("encode-time adapter:");
{
  const a = new EncodeTimeAdapter();
  check(a.current() === "240p15", "adapter starts at 240p15");
  check(a.badge() === "adaptive \xB7 320\xD7240@15", "badge states the honest capture");
}
{
  const a = new EncodeTimeAdapter({ windowSize: 4, minDwellMs: 0 });
  for (let i = 0; i < 3; i++) a.feed(1e3, i * 100);
  check(a.current() === "240p15", "warm-up feeds never switch");
}
{
  const a = new EncodeTimeAdapter({ windowSize: 3, minDwellMs: 0 });
  a.feed(8, 0);
  a.feed(8, 100);
  let mode = a.feed(8, 200);
  check(mode === "240p30", "climb first for the drop test");
  a.feed(25, 300);
  a.feed(25, 400);
  mode = a.feed(25, 500);
  check(mode === "240p15", "sustained over-240p30-budget drops to the 240p15 floor");
  check(a.badge() === "adaptive \xB7 320\xD7240@15", "badge follows the drop");
}
{
  const a = new EncodeTimeAdapter({ windowSize: 3, minDwellMs: 0 });
  a.feed(5, 0);
  a.feed(5, 100);
  const mode = a.feed(5, 200);
  check(mode === "240p30", "first climb lands on 240p30");
  a.feed(5, 300);
  a.feed(5, 400);
  const mode2 = a.feed(5, 500);
  check(mode2 === "480p15", "sustained cheap encodes climb to 480p15");
  check(a.badge() === "adaptive \xB7 640\xD7480@15", "badge states 640\xD7480@15");
}
{
  const a = new EncodeTimeAdapter({ windowSize: 2, minDwellMs: 1e3 });
  a.feed(8, 0);
  const climbed = a.feed(8, 500);
  check(climbed === "240p30", "first switch ignores dwell (nothing to dampen)");
  a.feed(1e3, 600);
  const stuck = a.feed(1e3, 1400);
  check(stuck === "240p30", "dwell suppresses switching within 1000ms of the last switch");
  const freed = a.feed(1e3, 1600);
  check(freed === "240p15", "after the dwell a sustained over-budget window drops");
}
console.log(failures === 0 ? "\nCAPTURE CORE GREEN" : `
${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
