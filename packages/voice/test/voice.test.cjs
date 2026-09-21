"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var src_exports = {};
__export(src_exports, {
  DtxGate: () => DtxGate,
  KeyframeGate: () => KeyframeGate,
  LossSim: () => LossSim,
  MULTIRATE: () => MULTIRATE,
  PlaybackClock: () => PlaybackClock,
  RungPicker: () => RungPicker,
  SimulcastRouter: () => SimulcastRouter,
  SpeakingAnnouncer: () => SpeakingAnnouncer,
  computeRms: () => computeRms
});
function computeRms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}
var MULTIRATE, DtxGate, LossSim, PlaybackClock, SpeakingAnnouncer, SimulcastRouter, RungPicker, KeyframeGate;
var init_src = __esm({
  "src/index.ts"() {
    "use strict";
    MULTIRATE = {
      sampleRate: 16e3,
      /** One 20 ms Opus frame at 16 kHz. */
      windowSamples: 320,
      windowMs: 20,
      opusBitrate: 24e3
    };
    DtxGate = class {
      constructor(threshold = 4e-3, keepAliveWindows = 20) {
        this.threshold = threshold;
        this.keepAliveWindows = keepAliveWindows;
      }
      enabled = true;
      silentRun = 0;
      /** Returns true when the window's chunk should be sent. */
      process(rms) {
        if (!this.enabled) return true;
        const silent = rms < this.threshold;
        this.silentRun = silent ? this.silentRun + 1 : 0;
        return !(silent && this.silentRun % this.keepAliveWindows !== 0);
      }
      get isSilent() {
        return this.silentRun > 0;
      }
    };
    LossSim = class {
      constructor(rate, seed = 2654435769) {
        this.rate = rate;
        this.state = seed >>> 0 || 1;
      }
      state;
      /** Returns true when the envelope survives. */
      decide() {
        if (this.rate <= 0) return true;
        let x = this.state;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.state = x >>> 0;
        return this.state / 4294967296 >= this.rate;
      }
    };
    PlaybackClock = class {
      constructor(bufferMs = 40) {
        this.bufferMs = bufferMs;
      }
      nextPlayAt = 0;
      /** Returns the absolute time the chunk should start playing. */
      schedule(nowMs, durationMs) {
        const startAt = Math.max(nowMs + this.bufferMs, this.nextPlayAt);
        this.nextPlayAt = startAt + durationMs;
        return startAt;
      }
    };
    SpeakingAnnouncer = class {
      constructor(holdWindows = 15, maxStreak = 1 << 20) {
        this.holdWindows = holdWindows;
        this.maxStreak = maxStreak;
      }
      speaking = false;
      silentStreak = 0;
      feed(speakingNow) {
        if (speakingNow) {
          this.silentStreak = 0;
          if (this.speaking) return null;
          this.speaking = true;
          return "on";
        }
        if (!this.speaking) return null;
        this.silentStreak = Math.min(this.silentStreak + 1, this.maxStreak);
        if (this.silentStreak < this.holdWindows) return null;
        this.speaking = false;
        this.silentStreak = 0;
        return "off";
      }
    };
    SimulcastRouter = class {
      constructor(options = {}) {
        this.options = options;
      }
      onFrame = null;
      onKeyframe = null;
      frameIds = { 1: 0, 2: 0 };
      lastKeyframeMs = Number.NEGATIVE_INFINITY;
      push(nowMs) {
        const isKeyframe = nowMs - this.lastKeyframeMs >= (this.options.keyframeIntervalMs ?? 1e3);
        if (isKeyframe) this.lastKeyframeMs = nowMs;
        for (const rung of [1, 2]) {
          const frameId = ++this.frameIds[rung];
          this.onFrame?.(rung, frameId, isKeyframe);
          if (isKeyframe) this.onKeyframe?.(rung, frameId);
        }
      }
    };
    RungPicker = class {
      current = 1;
      feed(lossPercent) {
        if (this.current === 1 && lossPercent >= 10) this.current = 2;
        else if (this.current === 2 && lossPercent < 5) this.current = 1;
        return this.current;
      }
    };
    KeyframeGate = class {
      opened = false;
      lastKeyframeId = null;
      open(frameId) {
        this.opened = true;
        this.lastKeyframeId = frameId;
      }
      canRender() {
        return this.opened;
      }
    };
  }
});

// test/voice.test.ts
init_src();
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function main() {
  console.log("@qord/voice unit tests");
  const silence = new Float32Array(320);
  check(computeRms(silence) === 0, "rms of digital silence is 0");
  const fullScale = new Float32Array(320).fill(0.5);
  check(Math.abs(computeRms(fullScale) - 0.5) < 1e-9, "rms of constant 0.5 is 0.5");
  const sine = new Float32Array(320);
  for (let i = 0; i < 320; i++) sine[i] = Math.sin(2 * Math.PI * i / 320);
  check(computeRms(sine) > 0.5 && computeRms(sine) < 0.75, "rms of full-scale sine in range");
  check(MULTIRATE.windowSamples === 320, "20 ms window = 320 samples at 16 kHz");
  const gate = new DtxGate();
  check(gate.process(computeRms(silence)) === false, "silence is suppressed");
  check(gate.process(computeRms(silence)) === false, "continued silence suppressed (run=2)");
  check(gate.process(computeRms(fullScale)) === true, "speech passes");
  let kept = 0;
  const g2 = new DtxGate();
  for (let i = 0; i < 40; i++) if (g2.process(computeRms(silence))) kept++;
  check(kept === 2, `keepalive: exactly one window per 20 passes during silence (got ${kept})`);
  const g3 = new DtxGate();
  g3.enabled = false;
  let passed = 0;
  for (let i = 0; i < 40; i++) if (g3.process(computeRms(silence))) passed++;
  check(passed === 40, "disabled gate never suppresses");
  const sim = new LossSim(0.5, 1234);
  const decisions = Array.from({ length: 200 }, () => sim.decide());
  const dropped = decisions.filter((d) => !d).length;
  check(dropped > 70 && dropped < 130, `50% drop rate lands near 100/200 (got ${dropped})`);
  const sim2 = new LossSim(0.5, 1234);
  check(
    Array.from({ length: 200 }, () => sim2.decide()).join() === decisions.join(),
    "same seed reproduces the same sequence"
  );
  const sim0 = new LossSim(0, 7);
  check(Array.from({ length: 50 }, () => sim0.decide()).every(Boolean), "0% rate drops nothing");
  const ann = new SpeakingAnnouncer();
  check(ann.feed(true) === "on", "first speech announces on");
  check(ann.feed(true) === null, "continued speech is not re-announced");
  check(ann.feed(false) === null, "brief silence holds speaking on");
  check(ann.feed(false) === null, "silence inside hold window still holds");
  for (let i = 0; i < 12; i++) ann.feed(false);
  check(ann.feed(false) === "off", "sustained silence announces off (streak 15)");
  check(ann.feed(false) === null, "off is announced once");
  const clock = new PlaybackClock(40);
  let now = 1e3;
  const first = clock.schedule(now, 20);
  check(first === now + 40, "first chunk plays one buffer ahead");
  now = 1005;
  const second = clock.schedule(now, 20);
  check(second === first + 20, "next chunk chains after the previous");
  now = 2e3;
  const third = clock.schedule(now, 20);
  check(third === now + 40, "gap resets the chain to now + buffer");
  const burst = clock.schedule(now, 20);
  check(burst === third + 20, "burst chunks queue instead of overlapping");
  {
    const router = new SimulcastRouter({ keyframeIntervalMs: 1e3 });
    const frames = [];
    router.onFrame = (rung, frameId, isKeyframe) => frames.push({ rung, frameId, isKeyframe });
    const announcements = [];
    router.onKeyframe = (rung, frameId) => announcements.push({ rung, frameId });
    for (let t = 0; t < 970; t += 33) router.push(t);
    check(frames.filter((f) => f.isKeyframe).length === 2, "first frame is a keyframe per rung (2 rungs)");
    router.push(1e3);
    check(frames.length === 62, `every frame fans out to both rungs (got ${frames.length})`);
    const kf1000 = frames.filter((f) => f.isKeyframe && f.frameId === 31);
    check(kf1000.length === 2, "frame at 1000 ms is a keyframe on both rungs");
    check(announcements.length === 4, `keyframe announcements per rung (got ${announcements.length})`);
    const rung1Ids = frames.filter((f) => f.rung === 1).map((f) => f.frameId);
    check(rung1Ids.length === 31 && new Set(rung1Ids).size === 31, "rung 1 frameIds increment independently");
  }
  {
    const picker = new RungPicker();
    check(picker.feed(1) === 1, "healthy loss keeps rung 1");
    check(picker.feed(7) === 1, "mid loss (5..10) keeps current rung");
    check(picker.feed(12) === 2, "loss >= 10 downgrades to rung 2");
    check(picker.feed(7) === 2, "mid loss keeps rung 2 (hysteresis)");
    check(picker.feed(3) === 1, "loss < 5 upgrades back to rung 1");
  }
  {
    const gate2 = new (init_src(), __toCommonJS(src_exports)).KeyframeGate();
    check(gate2.canRender() === false, "closed until a keyframe arrives");
    gate2.open(42);
    check(gate2.canRender() === true, "opens on keyframe announcement");
    check(gate2.lastKeyframeId === 42, "records the announced frame id");
  }
  console.log(failures === 0 ? "VOICE LOGIC TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
