// @qord/voice unit tests — node-runnable logic for the M1 voice path.
// Red phase: src/ does not exist yet; these pin the DTX gate, loss
// simulator, and speaking announcer the sender will be built on.
import {
  DtxGate,
  PlaybackClock,
  computeRms,
  LossSim,
  SpeakingAnnouncer,
  SimulcastRouter,
  RungPicker,
  KeyframeGate,
  RungOverride,
  MULTIRATE,
  SCREEN_PRESET,
  screenRungSpecs,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('@qord/voice unit tests');

  // --- RMS
  const silence = new Float32Array(320); // all zero
  check(computeRms(silence) === 0, 'rms of digital silence is 0');
  const fullScale = new Float32Array(320).fill(0.5);
  check(Math.abs(computeRms(fullScale) - 0.5) < 1e-9, 'rms of constant 0.5 is 0.5');
  const sine = new Float32Array(320);
  for (let i = 0; i < 320; i++) sine[i] = Math.sin((2 * Math.PI * i) / 320);
  check(computeRms(sine) > 0.5 && computeRms(sine) < 0.75, 'rms of full-scale sine in range');

  // --- DTX gate (call.ts constants: threshold 0.004, keepalive 20 windows)
  check(MULTIRATE.windowSamples === 320, '20 ms window = 320 samples at 16 kHz');
  const gate = new DtxGate();
  check(gate.process(computeRms(silence)) === false, 'silence is suppressed');
  check(gate.process(computeRms(silence)) === false, 'continued silence suppressed (run=2)');
  check(gate.process(computeRms(fullScale)) === true, 'speech passes');
  // After speech the run resets; 19 silent windows suppress, the 20th passes.
  let kept = 0;
  const g2 = new DtxGate();
  for (let i = 0; i < 40; i++) if (g2.process(computeRms(silence))) kept++;
  check(kept === 2, `keepalive: exactly one window per 20 passes during silence (got ${kept})`);

  // Disabled gate passes everything.
  const g3 = new DtxGate();
  g3.enabled = false;
  let passed = 0;
  for (let i = 0; i < 40; i++) if (g3.process(computeRms(silence))) passed++;
  check(passed === 40, 'disabled gate never suppresses');

  // --- Loss simulator (seeded, deterministic)
  const sim = new LossSim(0.5, 1234);
  const decisions = Array.from({ length: 200 }, () => sim.decide());
  const dropped = decisions.filter((d) => !d).length;
  check(dropped > 70 && dropped < 130, `50% drop rate lands near 100/200 (got ${dropped})`);
  const sim2 = new LossSim(0.5, 1234);
  check(Array.from({ length: 200 }, () => sim2.decide()).join() === decisions.join(),
    'same seed reproduces the same sequence');
  const sim0 = new LossSim(0, 7);
  check(Array.from({ length: 50 }, () => sim0.decide()).every(Boolean), '0% rate drops nothing');

  // --- Speaking announcer: transitions only, with silence hold-off
  const ann = new SpeakingAnnouncer();
  check(ann.feed(true) === 'on', 'first speech announces on');
  check(ann.feed(true) === null, 'continued speech is not re-announced');
  check(ann.feed(false) === null, 'brief silence holds speaking on');
  check(ann.feed(false) === null, 'silence inside hold window still holds');
  for (let i = 0; i < 12; i++) ann.feed(false); // streaks 3..14 of the 15-window hold
  check(ann.feed(false) === 'off', 'sustained silence announces off (streak 15)');
  check(ann.feed(false) === null, 'off is announced once');

  // --- Playback clock: never schedule in the past, never overlap
  const clock = new PlaybackClock(40); // 40 ms minimum jitter buffer
  let now = 1000;
  const first = clock.schedule(now, 20);
  check(first === now + 40, 'first chunk plays one buffer ahead');
  now = 1005;
  const second = clock.schedule(now, 20);
  check(second === first + 20, 'next chunk chains after the previous');
  now = 2000; // long gap — play "now + buffer" instead of drifting
  const third = clock.schedule(now, 20);
  check(third === now + 40, 'gap resets the chain to now + buffer');
  const burst = clock.schedule(now, 20);
  check(burst === third + 20, 'burst chunks queue instead of overlapping');

  // --- Simulcast router: three-rung fan-out with 1 s keyframe cadence
  {
    const router = new SimulcastRouter({ keyframeIntervalMs: 1000 });
    const frames: Array<{ rung: number; frameId: number; isKeyframe: boolean }> = [];
    router.onFrame = (rung, frameId, isKeyframe) => frames.push({ rung, frameId, isKeyframe });
    const announcements: Array<{ rung: number; frameId: number }> = [];
    router.onKeyframe = (rung, frameId) => announcements.push({ rung, frameId });

    // 30 fps: frames at 0..33..966 ms (P-frames), then 1000 ms (keyframe).
    for (let t = 0; t < 970; t += 33) router.push(t);
    check(frames.filter((f) => f.isKeyframe).length === 3, 'first frame is a keyframe per rung (3 rungs)');
    router.push(1000);
    check(frames.length === 93, `every frame fans out to all three rungs (got ${frames.length})`);
    const kf1000 = frames.filter((f) => f.isKeyframe && f.frameId === 31);
    check(kf1000.length === 3, 'frame at 1000 ms is a keyframe on every rung');
    check(announcements.length === 6, `keyframe announcements per rung (got ${announcements.length})`);
    const rung1Ids = frames.filter((f) => f.rung === 1).map((f) => f.frameId);
    check(rung1Ids.length === 31 && new Set(rung1Ids).size === 31, 'rung 1 frameIds increment independently');
    const rung3Ids = frames.filter((f) => f.rung === 3).map((f) => f.frameId);
    check(rung3Ids.length === 31 && new Set(rung3Ids).size === 31, 'rung 3 frameIds increment independently');
  }

  // --- Rung picker: 5%/10% hysteresis, one step per decision
  {
    const picker = new RungPicker();
    check(picker.feed(1) === 2, 'healthy loss climbs one step (1 → 2)');
    check(picker.feed(1) === 3, 'sustained healthy loss climbs to rung 3');
    check(picker.feed(7) === 3, 'mid loss (5..10) keeps current rung');
    check(picker.feed(12) === 2, 'loss >= 10 downgrades one step (3 → 2)');
    check(picker.feed(12) === 1, 'sustained loss downgrades again (2 → 1)');
    check(picker.feed(7) === 1, 'mid loss keeps rung 1 (hysteresis)');
    check(picker.feed(3) === 2, 'loss < 5 upgrades back up one step');
  }

  // --- Picker resync: releasing a pin leaves the internal state stale —
  // re-anchor before the next decision (wasm live gate catch).
  {
    const picker = new RungPicker();
    picker.resync(3);
    check(picker.feed(1) === 3, 'resynced to 3: clean loss holds rung 3 (no phantom climb)');
    check(picker.feed(12) === 2, 'resynced to 3: loss drops one step to 2');
    picker.resync(1);
    check(picker.feed(12) === 1, 'resynced to 1: the floor holds under loss');
  }

  // --- Keyframe gate: render only after the gate opens post-switch
  {
    const gate = new KeyframeGate();
    check(gate.canRender() === false, 'closed until a keyframe arrives');
    gate.open(42);
    check(gate.canRender() === true, 'opens on keyframe announcement');
    check(gate.lastKeyframeId === 42, 'records the announced frame id');
  }

  // --- Screen text preset (M3): rung spec factory.
  // Rung 1 = capture resolution capped at 1920×1080; rung 2 = 50% linear
  // scale of rung 1; quality 80; fps cap 10; 1 s keyframes (same
  // SimulcastRouter machinery as camera).
  {
    check(SCREEN_PRESET.maxWidth === 1920 && SCREEN_PRESET.maxHeight === 1080,
      'screen preset caps capture at 1920×1080');
    check(SCREEN_PRESET.quality === 80, 'screen preset quality is 80');
    check(SCREEN_PRESET.fpsCap === 10, 'screen preset fps cap is 10');
    check(SCREEN_PRESET.keyframeIntervalMs === 1000, 'screen preset keyframes every 1 s');

    // A 4K landscape capture is capped to 1920×1080, aspect kept.
    const fourK = screenRungSpecs(3840, 2160);
    check(fourK[0].rung === 1 && fourK[0].width === 1920 && fourK[0].height === 1080,
      'rung 1 caps 4K to 1920×1080');
    check(fourK[1].width === 960 && fourK[1].height === 540,
      'rung 2 is 50% linear scale of rung 1');

    // A capture under the cap is left alone on rung 1.
    const small = screenRungSpecs(1280, 720);
    check(small[0].width === 1280 && small[0].height === 720,
      'rung 1 leaves an under-cap capture untouched');
    check(small[1].width === 640 && small[1].height === 360, 'rung 2 halves 720p');

    // Portrait captures cap on the short axis instead.
    const portrait = screenRungSpecs(1080, 2400);
    check(portrait[0].width === 486 && portrait[0].height === 1080,
      'portrait capture caps to 1080 on the long axis');

    // Text preset tuning rides every rung.
    for (const spec of fourK) {
      check(spec.quality === 80, `rung ${spec.rung} quality 80`);
      check(spec.fpsCap === 10, `rung ${spec.rung} fps cap 10`);
      check(spec.keyframeIntervalMs === 1000, `rung ${spec.rung} 1 s keyframes`);
      check(spec.width > 0 && spec.height > 0, `rung ${spec.rung} dimensions positive`);
    }
  }

  // --- RungOverride (honest-adaptation_20260923): per-tile manual rung
  // override — pinned tiles suppress the loss-driven adapter.
  {
    const override = new RungOverride();
    const tile = (name: string, kind: 'camera' | 'screen') => `${name}:${kind}`;

    check(override.canAdapt(tile('alice', 'camera')), 'unpinned tiles adapt (default auto)');
    check(override.mode(tile('alice', 'camera')) === 'auto', 'default mode is auto');
    check(override.badge(tile('alice', 'camera'), 1) === '', 'auto on native rung: no cause badge');

    override.set(tile('alice', 'camera'), 2);
    check(!override.canAdapt(tile('alice', 'camera')), 'pinned tile suppresses the adapter');
    check(override.badge(tile('alice', 'camera'), 2, 'camera') === 'pinned 160×120', 'pinned low rung badge names the pin');
    check(override.badge(tile('alice', 'camera'), 1, 'camera') === 'pinned 160×120', 'badge follows the pin, not the active rung');

    // A second tile stays independent.
    check(override.canAdapt(tile('bob', 'camera')), 'pinning one tile leaves others on auto');
    override.set(tile('bob', 'screen'), 1);
    // Screen tiles state rung numbers, not camera dimensions: their rung 2
    // is half-scale of rung 1 (capped at 1080), so '160×120' would lie.
    check(override.badge(tile('bob', 'screen'), 1, 'screen') === 'pinned high', 'screen pin high badge');
    override.set(tile('bob', 'screen'), 2);
    check(override.badge(tile('bob', 'screen'), 1, 'screen') === 'pinned low', 'screen pin low badge follows the pin');
    override.set(tile('bob', 'screen'), 'auto');
    check(override.badge(tile('bob', 'screen'), 2, 'screen') === 'low bw — low rung',
      'screen auto on rung 2 states the low-bandwidth cause without camera numbers');

    // Resuming auto re-enables adaptation and states the low-bw cause.
    override.set(tile('alice', 'camera'), 'auto');
    check(override.canAdapt(tile('alice', 'camera')), 'auto resumes adaptation');
    check(override.badge(tile('alice', 'camera'), 2, 'camera') === 'low bw — 160×120',
      'auto on the low rung states the low-bandwidth cause');
    check(override.badge(tile('alice', 'camera'), 1, 'camera') === '', 'auto on native rung: no cause badge again');
  }

  console.log(failures === 0 ? 'VOICE LOGIC TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
