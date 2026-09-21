"use strict";

// src/index.ts
var MULTIRATE = {
  sampleRate: 16e3,
  /** One 20 ms Opus frame at 16 kHz. */
  windowSamples: 320,
  windowMs: 20,
  opusBitrate: 24e3
};
function computeRms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}
var DtxGate = class {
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
var LossSim = class {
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
var PlaybackClock = class {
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
var SpeakingAnnouncer = class {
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

// test/voice.test.ts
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
  console.log(failures === 0 ? "VOICE LOGIC TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
