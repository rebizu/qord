// @qord/voice unit tests — node-runnable logic for the M1 voice path.
// Red phase: src/ does not exist yet; these pin the DTX gate, loss
// simulator, and speaking announcer the sender will be built on.
import {
  DtxGate,
  PlaybackClock,
  computeRms,
  LossSim,
  SpeakingAnnouncer,
  MULTIRATE,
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

  console.log(failures === 0 ? 'VOICE LOGIC TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
