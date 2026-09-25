// EDL v3 text-overlay tests (editor-polish_20260925 phase 2): validation
// (additive over v2), active-at selection, layout math, and label
// truncation — all pure, node-tested.
import {
  renderPlan,
  validateEdl,
  overlaysActiveAt,
  overlayLayout,
  truncateLabel,
  type EditDecisions,
  type TextOverlay,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const baseEdl: EditDecisions = {
  lanes: { video: 1, audio: 0 },
  segments: [],
};

function main(): number {
  console.log('@qord/editor overlays (EDL v3):');

  // --- v2 compat: no overlays field is valid
  check(validateEdl(baseEdl, {}).length === 0, 'v2 EDL without overlays validates');

  // --- a well-formed overlay validates
  const good: TextOverlay = { text: 'hello', startUs: 0, endUs: 1_000_000 };
  check(validateEdl({ ...baseEdl, overlays: [good] }, {}).length === 0, 'minimal overlay validates (defaults implied)');

  // --- validation problems
  const problemsFor = (overlays: unknown): string[] =>
    validateEdl({ ...baseEdl, overlays }, {});
  check(problemsFor('nope').some((p) => p.includes('overlays')), 'non-array overlays rejected');
  check(problemsFor([{ ...good, text: '' }]).some((p) => p.includes('text')), 'empty text rejected');
  check(problemsFor([{ ...good, text: 42 }]).some((p) => p.includes('text')), 'non-string text rejected');
  check(problemsFor([{ ...good, startUs: 2_000_000, endUs: 1_000_000 }]).some((p) => p.includes('range')),
    'reversed overlay range rejected');
  check(problemsFor([{ ...good, x: 1.5 }]).some((p) => p.includes('x')), 'x beyond 1 rejected');
  check(problemsFor([{ ...good, y: -0.1 }]).some((p) => p.includes('y')), 'negative y rejected');
  check(problemsFor([{ ...good, fontSize: 0 }]).some((p) => p.includes('fontSize')), 'non-positive fontSize rejected');
  check(problemsFor([{ ...good, align: 'middle' }]).some((p) => p.includes('align')), 'unknown align rejected');
  check(problemsFor([{ ...good, rotation: 90 }]).length === 0, 'rotation 90 valid');
  check(problemsFor([{ ...good, color: '#fff', fontFamily: 'monospace' }]).length === 0, 'color/fontFamily valid');

  // --- active-at selection (array order = z-order)
  const edl = {
    ...baseEdl,
    overlays: [
      { text: 'bottom', startUs: 0, endUs: 2_000_000 },
      { text: 'top', startUs: 1_000_000, endUs: 3_000_000 },
    ],
  } as EditDecisions;
  check(overlaysActiveAt(edl, 500_000).length === 1, 'one overlay active early');
  check(overlaysActiveAt(edl, 1_500_000).length === 2, 'two overlays active mid');
  check(overlaysActiveAt(edl, 2_500_000).length === 1, 'one overlay active late');
  check(overlaysActiveAt(edl, 3_500_000).length === 0, 'none active after end');

  // --- layout math: fractions → pixels, defaults, alignment anchors
  const lay = overlayLayout({ text: 't', startUs: 0, endUs: 1_000_000 }, 640, 360, 500_000);
  check(lay !== null && lay.x === 320 && lay.y === 324, `default anchor is centered near the bottom (${lay?.x},${lay?.y})`);
  check(lay !== null && lay.fontPx === 24, 'default fontSize is 24 px at 360p reference');
  const left = overlayLayout({ text: 't', startUs: 0, endUs: 1_000_000, x: 0.25, y: 0.5, align: 'left', fontSize: 48 }, 1280, 720, 0);
  check(left !== null && left.x === 320 && left.y === 360, 'fractions map to output pixels');
  check(left !== null && left.fontPx === 96, 'fontSize scales with output height (48 @360p ref → 96 @720p)');
  const right = overlayLayout({ text: 't', startUs: 0, endUs: 1_000_000, x: 0.5, align: 'right' }, 640, 360, 0);
  check(right !== null && right.align === 'right', 'alignment passes through for the draw call');
  check(overlayLayout({ text: 't', startUs: 1_000_000, endUs: 2_000_000 }, 640, 360, 500_000) === null,
    'layout is null when the overlay is not active');
  const rot = overlayLayout({ text: 't', startUs: 0, endUs: 1_000_000, rotation: -15 }, 640, 360, 0);
  check(rot !== null && rot.rotation === -15, 'rotation passes through');

  // --- label truncation
  check(truncateLabel('short', 10) === 'short', 'short label untouched');
  check(truncateLabel('exactly-10', 10) === 'exactly-10', 'exact fit untouched');
  const cut = truncateLabel('a-very-long-source-label', 10);
  check(cut.length === 10 && cut.endsWith('…'), `over-long label truncates with an ellipsis (${cut})`);

  // --- renderPlan carries active overlays in z-order and extends duration
  const lateOv: EditDecisions = {
    lanes: { video: 1, audio: 0 },
    segments: [],
    overlays: [{ text: 'late', startUs: 2_000_000, endUs: 2_500_000 }],
  };
  const plan = renderPlan(lateOv, 30);
  check(plan.length === 75, `plan extends to cover the overlay end (got ${plan.length})`);
  check((plan[0]!.overlays ?? []).length === 0, 'no overlay on early frames');
  check((plan[70]!.overlays ?? []).length === 1 && plan[70]!.overlays![0]!.text === 'late',
    'overlay active on frames inside its range');
  check((plan[74]!.overlays ?? []).length === 1, 'overlay active up to (not incl.) endUs');

  console.log(failures === 0 ? 'OVERLAY TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
