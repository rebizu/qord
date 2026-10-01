// @qord/editor EDL v5 tests (editor-qol_20261001 phase 3): per-overlay
// opacity (0–1, default 1) and the z-order reorder helper (array order =
// z, v3 rule). v4/v3/v2 EDLs validate and render untouched — additive.
import {
  moveOverlay,
  validateEdl,
  validateOverlays,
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

const baseOverlay: TextOverlay = { text: 'hi', startUs: 0, endUs: 1_000_000 };

async function main(): Promise<number> {
  console.log('@qord/editor EDL v5 overlay tests');

  // --- validation: opacity bounds, defaults, old-version compat.
  check(validateOverlays([{ ...baseOverlay, opacity: 0 }]).length === 0, 'opacity 0 (invisible) validates');
  check(validateOverlays([{ ...baseOverlay, opacity: 1 }]).length === 0, 'opacity 1 validates');
  check(validateOverlays([{ ...baseOverlay, opacity: 0.35 }]).length === 0, 'fractional opacity validates');
  check(validateOverlays([{ ...baseOverlay }]).length === 0, 'no opacity (default 1) validates — v3 compat');
  for (const bad of [-0.1, 1.5, Number.NaN]) {
    const problems = validateOverlays([{ ...baseOverlay, opacity: bad }]);
    check(problems.some((p) => p.includes('opacity')), `opacity ${bad} rejected with the field named`);
  }
  const wrongType = validateOverlays([{ ...baseOverlay, opacity: 'ghost' } as unknown as TextOverlay]);
  check(wrongType.some((p) => p.includes('opacity')), 'non-numeric opacity rejected');

  // --- integration: a v4 EDL (gain/pan) + v3 overlays + v5 opacity all
  //     validate in one EDL (additive stack).
  {
    const edl: EditDecisions = {
      lanes: { video: 1, audio: 1 },
      segments: [{
        lane: { kind: 'audio', index: 0 },
        source: { kind: 'recording', id: 1 },
        fromUs: 0, toUs: 5_000_000, startUs: 0, gain: 0.5, pan: -0.25,
      }],
      overlays: [{ ...baseOverlay, opacity: 0.5 }],
    };
    check(validateEdl(edl, { 'recording:1': 10_000_000 }).length === 0,
      'v2+v3+v4+v5 fields validate together');
  }

  // --- moveOverlay: array order is z-order (last = top).
  {
    const src = [{ id: 'A' }, { id: 'B' }, { id: 'C' }] as unknown as TextOverlay[];
    const up = moveOverlay(src, 1, 1);
    check((up as unknown as Array<{ id: string }>).map((o) => o.id).join('') === 'ACB',
      'move +1 (bring forward) swaps with the next');
    const down = moveOverlay(src, 1, -1);
    check((down as unknown as Array<{ id: string }>).map((o) => o.id).join('') === 'BAC',
      'move −1 (send backward) swaps with the previous');
    check(src.map((o) => (o as unknown as { id: string }).id).join('') === 'ABC',
      'the input array is not mutated (history snapshots stringify it)');
    const top = moveOverlay(src, 0, 5);
    check((top as unknown as Array<{ id: string }>).map((o) => o.id).join('') === 'ABC',
      'delta beyond the top clamps in place');
    const bottom = moveOverlay(src, 2, -5);
    check((bottom as unknown as Array<{ id: string }>).map((o) => o.id).join('') === 'ABC',
      'delta below the bottom clamps in place');
    const same = moveOverlay(src, 9, 1);
    check(same.length === 3, 'out-of-range index returns a same-length copy');
    check(moveOverlay([], 0, 1).length === 0, 'empty overlays move nothing');
  }

  console.log(failures === 0 ? 'EDL V5 TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
