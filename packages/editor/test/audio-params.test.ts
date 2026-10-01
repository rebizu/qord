// @qord/editor EDL v4 tests (editor-share-mix_20261001 phase 3): per-segment
// gain/pan validation and the ONE audio-param derivation both the preview
// WebAudio graph and the export mixdown consume. v2/v3 EDLs (no gain/pan)
// validate and play untouched — additive bump, no version constant.
import { validateEdl, segmentAudioParams, type EditDecisions, type EditSegment } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const durations = { 'recording:1': 10_000_000 };

function edl(segments: EditSegment[]): EditDecisions {
  return {
    lanes: { video: 1, audio: 1 },
    segments,
  };
}

const baseSegment: EditSegment = {
  lane: { kind: 'audio', index: 0 },
  source: { kind: 'recording', id: 1 },
  fromUs: 0,
  toUs: 5_000_000,
  startUs: 0,
};

async function main(): Promise<number> {
  console.log('@qord/editor EDL v4 gain/pan tests');

  // --- additive compat: a v2/v3-shaped EDL (fades, crossfade, overlays,
  //     no gain/pan) validates clean and derives default params.
  {
    const v3: EditDecisions = {
      lanes: { video: 1, audio: 1 },
      segments: [{
        ...baseSegment,
        fadeInUs: 500_000,
        fadeOutUs: 250_000,
        transition: { kind: 'crossfade', us: 100_000 },
      }],
      overlays: [],
    };
    check(validateEdl(v3, durations).length === 0, 'v3-shaped EDL (fades + crossfade + overlays) validates clean');
    const params = segmentAudioParams(v3.segments[0]!, 2_000_000);
    check(params.gain === 1 && params.pan === 0, 'no gain/pan fields derive unity defaults');
  }

  // --- validation: legal bounds accepted.
  {
    const problems = validateEdl(edl([
      { ...baseSegment, gain: 0 },
      { ...baseSegment, startUs: 6_000_000, gain: 2, pan: -1 },
      { ...baseSegment, startUs: 12_000_000, gain: 1.5, pan: 1 },
    ]), durations);
    check(problems.length === 0, `gain 0/2/1.5 and pan -1/1 validate clean (${problems.join('; ')})`);
  }

  // --- validation: out-of-range / non-finite rejected, field named.
  {
    const bad = validateEdl(edl([{ ...baseSegment, gain: -0.1 }]), durations);
    check(bad.some((p) => p.includes('gain')), 'negative gain rejected');
    const tooLoud = validateEdl(edl([{ ...baseSegment, gain: 2.5 }]), durations);
    check(tooLoud.some((p) => p.includes('gain')), 'gain above 2 rejected');
    // Wrong-typed JSON arrives as `unknown` at runtime — the cast is the point.
    const notANumber = validateEdl(edl([{ ...baseSegment, gain: 'loud' } as unknown as EditSegment]), durations);
    check(notANumber.some((p) => p.includes('gain')), 'non-numeric gain rejected');
    const nan = validateEdl(edl([{ ...baseSegment, gain: Number.NaN }]), durations);
    check(nan.some((p) => p.includes('gain')), 'NaN gain rejected');
    const panLow = validateEdl(edl([{ ...baseSegment, pan: -1.5 }]), durations);
    check(panLow.some((p) => p.includes('pan')), 'pan below -1 rejected');
    const panHigh = validateEdl(edl([{ ...baseSegment, pan: 1.2 }]), durations);
    check(panHigh.some((p) => p.includes('pan')), 'pan above 1 rejected');
    const gainProblem = validateEdl(edl([{ ...baseSegment, gain: 0.5, pan: 9 }]), durations);
    check(gainProblem.length === 1 && gainProblem[0]!.includes('pan'),
      'legal gain does not mask an illegal pan');
  }

  // --- segmentAudioParams: explicit values pass through; pan is
  //     position-independent.
  {
    const seg: EditSegment = { ...baseSegment, gain: 0.25, pan: -0.5 };
    const early = segmentAudioParams(seg, 0);
    const late = segmentAudioParams(seg, 4_000_000);
    check(early.gain === 0.25 && late.gain === 0.25, 'explicit gain passes through unchanged');
    check(early.pan === -0.5 && late.pan === -0.5, 'pan is position-independent');
  }

  // --- fade composition: fades multiply INTO gain (silence-keeping rule) —
  //     a muted segment stays muted mid-fade; a half-faded segment is half
  //     its base gain.
  {
    const fadeIn: EditSegment = { ...baseSegment, gain: 0.5, fadeInUs: 1_000_000 };
    check(segmentAudioParams(fadeIn, 0).gain === 0, 'fade-in start composes to silence');
    check(Math.abs(segmentAudioParams(fadeIn, 500_000).gain - 0.25) < 1e-9,
      'mid-fade gain is base × fade fraction');
    check(segmentAudioParams(fadeIn, 1_000_000).gain === 0.5, 'fade-in end restores base gain');

    const fadeOut: EditSegment = { ...baseSegment, gain: 2, fadeOutUs: 1_000_000 };
    check(segmentAudioParams(fadeOut, 4_500_000).gain === 1, 'fade-out tail scales the base gain');
    check(segmentAudioParams(fadeOut, 4_000_000).gain === 2, 'before the fade-out window gain is untouched');

    const muted: EditSegment = { ...baseSegment, gain: 0, fadeInUs: 1_000_000 };
    check(segmentAudioParams(muted, 500_000).gain === 0, 'a muted segment stays silent mid-fade');
  }

  // --- validateEdl + params agree: an EDL at the boundary values plays at
  //     exactly those values.
  {
    const boundary = edl([{ ...baseSegment, gain: 2, pan: -1 }]);
    check(validateEdl(boundary, durations).length === 0, 'boundary values validate');
    const params = segmentAudioParams(boundary.segments[0]!, 0);
    check(params.gain === 2 && params.pan === -1, 'boundary values derive verbatim params');
  }

  console.log(failures === 0 ? 'EDL V4 TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
