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
  type EditDecisions,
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

  console.log(failures === 0 ? 'EDITOR TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
