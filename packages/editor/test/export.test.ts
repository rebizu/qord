// Export render core tests (editor-export_20260924 phase 1): the offline
// render plan (frames → layers with source positions + blended alphas), the
// audio mixdown placements, and the stream assembly constants.
import { renderPlan, audioMixdown, QOV_END_MARKER, type EditDecisions } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Narrow the source union for assertions — every EDL here uses recordings. */
function srcId(source: EditDecisions['segments'][number]['source']): number {
  return source.kind === 'recording' ? source.id : -1;
}

const edl: EditDecisions = {
  lanes: { video: 2, audio: 1 },
  segments: [
    // Base video: 0 → 4.0s, fade-in 1s, fade-out 0.8s
    { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 1 },
      fromUs: 0, toUs: 4_000_000, startUs: 0, fadeInUs: 1_000_000, fadeOutUs: 800_000 },
    // PiP video: 1 → 3s, crossfading in over 0.5s
    { lane: { kind: 'video', index: 1 }, source: { kind: 'recording', id: 2 },
      fromUs: 500_000, toUs: 2_500_000, startUs: 1_000_000,
      transition: { kind: 'crossfade', us: 500_000 } },
    // Audio: 0 → 3.5s
    { lane: { kind: 'audio', index: 0 }, source: { kind: 'recording', id: 3 },
      fromUs: 0, toUs: 3_500_000, startUs: 0 },
  ],
};

function main(): number {
  console.log('@qord/editor export tests');

  // --- render plan
  const plan = renderPlan(edl, 25);
  check(plan.length === 100, '25 fps over 4.0 s = 100 frames');
  check(plan[0]!.us === 0 && plan[1]!.us === 40_000, 'frame timestamps step 1/fps');
  check(plan[0]!.layers.length === 1, 't=0: base video + nothing else');
  const mid = plan[50]!; // t = 2.0s
  check(mid.layers.length === 2, 't=2.0s: both video layers active (audio rides the mixdown)');
  const baseMid = mid.layers.find((l) => srcId(l.segment.source) === 1)!;
  check(baseMid.alpha === 1, 'base past its fades is opaque');
  check(baseMid.sourceUs === 2_000_000, 'source position maps 1:1 for a from=0 trim');
  const pipMid = mid.layers.find((l) => srcId(l.segment.source) === 2)!;
  check(pipMid.sourceUs === 1_500_000, 'PiP source maps through its trim offset');
  check(pipMid.alpha === 1, 'PiP past its crossfade window is opaque');
  const at150 = plan[37]!; // t = 1.48s
  const pipEarly = at150.layers.find((l) => srcId(l.segment.source) === 2)!;
  check(pipEarly !== undefined && pipEarly.alpha > 0 && pipEarly.alpha < 1,
    'PiP alpha ramps inside its crossfade window');
  const baseAt200 = plan[5]!; // t = 0.2s, inside the 1s fade-in
  check(baseAt200.layers[0]!.alpha === 0.2, 'fade-in alpha ramps from black');
  const baseAt3800 = plan[95]!; // t = 3.8s, inside the 0.8s fade-out
  check(Math.abs(baseAt3800.layers[0]!.alpha - 0.25) < 0.01, 'fade-out ramps to black');

  // --- audio mixdown
  const mix = audioMixdown(edl, 48_000);
  check(mix.length === 1, 'one audio placement for one audio segment');
  const place = mix[0]!;
  check(place.startSample === 0, 'audio starts at sample 0');
  check(place.endSample === Math.round((3.5e6 / 1e6) * 48_000), 'placement ends at the segment timeline end');
  check(place.sourceFromSample === 0 && place.sourceToSample === 3_500_000 * 0.048,
    'source trim maps at the output rate');

  // --- stream assembly
  check(QOV_END_MARKER.length === 10 && QOV_END_MARKER[0] === 0xff, 'END marker is FF 00 ×9');

  console.log(failures === 0 ? 'EXPORT TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
