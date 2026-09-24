// @qord/editor unit tests — esbuild+node, check() harness (protocol
// precedent). Covers the EDL model: structural validation and the timeline
// math the playback engine and the editor UI both drive
// (clip-editor_20260924 phase 2).
import {
  timelineDurationUs,
  validateEdl,
  segmentAt,
  segmentsActiveAt,
  clampSegmentToSource,
  snapTo,
  snapTargets,
  snapThresholdUs,
  crossfadeAlpha,
  fadeAlpha,
  type EditDecisions,
  type EditSegment,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const valid: EditDecisions = {
  lanes: { video: 2, audio: 1 },
  segments: [
    { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 3 }, fromUs: 0, toUs: 5_000_000, startUs: 0 },
    { lane: { kind: 'video', index: 1 }, source: { kind: 'recording', id: 4 }, fromUs: 1_000_000, toUs: 3_000_000, startUs: 1_000_000 },
    { lane: { kind: 'audio', index: 0 }, source: { kind: 'clip', shareId: 'abcd2345' }, fromUs: 0, toUs: 8_000_000, startUs: 0 },
  ],
};

function main(): number {
  console.log('@qord/editor unit tests');

  // --- structural validation
  check(validateEdl(valid, {}).length === 0, 'valid EDL passes');
  const durations = { 'recording:3': 6_000_000, 'recording:4': 4_000_000, 'clip:abcd2345': 8_000_000 };
  check(validateEdl(valid, durations).length === 0, 'valid EDL passes with source durations');
  check(validateEdl(null, {}).length > 0, 'null EDL rejected');
  check(validateEdl({}, {}).length > 0, 'EDL without lanes rejected');
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0]!, lane: { kind: 'video', index: 5 } }] }, {}).length > 0,
    'lane index beyond lane count rejected',
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ lane: { kind: 'audio', index: 0 }, source: { kind: 'recording', id: 1 }, fromUs: 0, toUs: 1, startUs: 0 }] }, {}).length > 0,
    'audio segment without an audio lane rejected',
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0]!, fromUs: 5_000_000, toUs: 5_000_000 }] }, {}).length > 0,
    'empty trim (fromUs == toUs) rejected',
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0]!, fromUs: 3_000_000, toUs: 1_000_000 }] }, {}).length > 0,
    'reversed trim rejected',
  );
  check(
    validateEdl(valid, { 'recording:3': 4_000_000 }).some((e) => e.includes('beyond')),
    'trim beyond known source duration rejected',
  );
  check(
    validateEdl({ lanes: { video: 2, audio: 1 }, segments: [valid.segments[0]!, { ...valid.segments[0]! }] }, {}).some((e) => e.includes('overlap')),
    'same-lane overlap rejected',
  );

  // --- timeline math
  check(timelineDurationUs(valid) === 8_000_000, 'timeline duration = furthest segment end');
  check(timelineDurationUs({ lanes: { video: 1, audio: 1 }, segments: [] }) === 0, 'empty timeline duration 0');
  check(segmentsActiveAt(valid, 2_000_000).length === 3, 'all three segments active mid-timeline');
  check(segmentsActiveAt(valid, 6_000_000).length === 1, 'only the long audio tail active past the video');
  check(segmentAt(valid, { kind: 'video', index: 0 }, 2_000_000)?.source.kind === 'recording', 'segmentAt resolves the video lane');
  check(segmentAt(valid, { kind: 'video', index: 1 }, 0) === null, 'PiP lane not yet started at 0');

  // --- trim clamp (trim handles must not leave the source)
  const clamped = clampSegmentToSource(valid.segments[0]!, 4_000_000);
  check(clamped.toUs === 4_000_000 && clamped.fromUs === 0, 'clamp pulls toUs back to the source length');
  check(clampSegmentToSource(valid.segments[0]!, 10_000_000).toUs === 5_000_000, 'in-range trim untouched');

  // --- snapping (editor-tools_20260924)
  const targets = [0, 1_000_000, 2_000_000, 5_000_000];
  check(snapTo(1_020_000, targets, 50_000) === 1_000_000, 'within threshold snaps to the second mark');
  check(snapTo(1_300_000, targets, 50_000) === 1_300_000, 'outside threshold keeps the raw value');
  check(snapTo(1_960_000, [1_000_000, 2_000_000], 50_000) === 2_000_000, 'nearest target wins');
  const segs = [
    { startUs: 0, toUs: 2_000_000, fromUs: 0 },
    { startUs: 3_000_000, toUs: 4_000_000, fromUs: 500_000 },
  ];
  // Edges deliberately OFF the second grid so the exclusion is observable.
  const dragged = { startUs: 500_000, toUs: 1_500_000, fromUs: 250_000 };
  const tset = snapTargets(segs, dragged, 5_000_000, 2_500_000);
  check(tset.includes(2_500_000) && tset.includes(0), 'targets include playhead and zero');
  check(tset.includes(3_000_000) && tset.includes(5_000_000), 'targets include neighbour edges');
  check(tset.includes(1_000_000) && !tset.includes(500_000) && !tset.includes(1_500_000),
    'second marks included, dragged edges excluded');
  check(snapThresholdUs(8, 990 / 5_000_000) === 40_404, 'threshold converts pixels at the zoom scale');

  // --- crossfade (EDL v2)
  const xfBase: EditDecisions = {
    lanes: { video: 1, audio: 0 },
    segments: [
      { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 1 }, fromUs: 0, toUs: 3_000_000, startUs: 0 },
      { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 2 }, fromUs: 0, toUs: 3_000_000, startUs: 2_500_000,
        transition: { kind: 'crossfade', us: 500_000 } },
    ],
  };
  check(validateEdl(xfBase, {}).length === 0, 'declared crossfade overlap accepted');
  const undeclared: EditDecisions = {
    lanes: { video: 1, audio: 0 },
    segments: [xfBase.segments[0]!, { ...xfBase.segments[1]!, transition: undefined }],
  };
  check(validateEdl(undeclared, {}).some((e) => e.includes('overlap')), 'undeclared overlap still rejected');
  const overDeclared: EditDecisions = {
    lanes: { video: 1, audio: 0 },
    segments: [xfBase.segments[0]!, { ...xfBase.segments[1]!, transition: { kind: 'crossfade', us: 400_000 } }],
  };
  check(validateEdl(overDeclared, {}).some((e) => e.includes('overlap')), 'overlap beyond the declared crossfade rejected');
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [
    xfBase.segments[0]!,
    { ...xfBase.segments[1]!, startUs: 2_000_000, transition: { kind: 'crossfade', us: 3_500_000 } },
  ] }, {}).some((e) => e.includes('crossfade')), 'crossfade longer than the incoming segment rejected');

  // During the window BOTH segments are active; the outgoing lives past its
  // old end for exactly the transition duration.
  const both = segmentsActiveAt(xfBase, 2_750_000);
  check(both.length === 2, 'both segments active mid-crossfade');
  check(segmentsActiveAt(xfBase, 3_200_000).length === 1, 'outgoing segment gone after the window');
  check(crossfadeAlpha(xfBase.segments[1]!, 2_500_000) === 0, 'crossfade alpha 0 at window start');
  check(Math.abs(crossfadeAlpha(xfBase.segments[1]!, 2_750_000) - 0.5) < 0.01, 'crossfade alpha 0.5 mid-window');
  check(crossfadeAlpha(xfBase.segments[1]!, 3_000_000) === 1, 'crossfade alpha 1 at window end');
  check(crossfadeAlpha(xfBase.segments[0]!, 1_000_000) === 1, 'segment without transition is opaque');

  // --- fades (EDL v2)
  const faded: EditSegment = { lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 1 },
    fromUs: 0, toUs: 3_000_000, startUs: 0, fadeInUs: 500_000, fadeOutUs: 1_000_000 };
  check(fadeAlpha(faded, 0) === 0, 'fade-in starts at black');
  check(fadeAlpha(faded, 250_000) === 0.5, 'fade-in ramps to half');
  check(fadeAlpha(faded, 1_000_000) === 1, 'fully opaque between fades');
  check(Math.abs(fadeAlpha(faded, 2_750_000) - 0.25) < 0.01, 'fade-out ramps down');
  check(fadeAlpha(faded, 3_000_000) === 0, 'fade-out ends at black');
  const noFades: EditSegment = { ...faded, fadeInUs: undefined, fadeOutUs: undefined };
  check(fadeAlpha(noFades, 0) === 1, 'no fades means fully opaque');
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ ...faded, fadeInUs: 4_000_000 }] }, {})
    .some((e) => e.includes('fade')), 'fade longer than the segment rejected');
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ ...faded, fadeInUs: 2_000_000, fadeOutUs: 2_000_000 }] }, {})
    .some((e) => e.includes('fade')), 'fadeIn + fadeOut beyond the segment rejected');
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [faded] }, {}).length === 0, 'valid fades accepted');

  console.log(failures === 0 ? 'EDITOR TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());

// --- snapping math (editor-tools_20260924 phase 1)

// --- fades + crossfade (editor-tools_20260924 phase 4)
