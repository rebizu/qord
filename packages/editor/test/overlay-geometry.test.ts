// @qord/editor overlay geometry tests (editor-followups_20260928 phase 1):
// multi-line splitting, axis-aligned bounds, and topmost-first hit-testing
// — all against an INJECTED stub text measurer (framework-free: no canvas).
import {
  overlayLines,
  overlayBounds,
  overlayHitTest,
  type TextOverlay,
  type TextMeasurer,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Deterministic stub: each character is 10 px wide at fontPx 1… i.e.
 * width = line.length * fontPx * 0.5 (so 'mm' at 24 px = 240 px). */
const measure: TextMeasurer = (line, fontPx) => line.length * fontPx * 0.5;

function ov(patch: Partial<TextOverlay>): TextOverlay {
  return { text: 'mm', startUs: 0, endUs: 10_000_000, ...patch };
}

function main(): number {
  console.log('@qord/editor overlay geometry:');

  // --- overlayLines: explicit \n splitting
  check(JSON.stringify(overlayLines('ab')) === '["ab"]', 'single line stays single');
  check(JSON.stringify(overlayLines('a\nb')) === '["a","b"]', 'two lines split on \\n');
  check(JSON.stringify(overlayLines('a\n\nb')) === '["a","","b"]', 'empty middle line is kept');
  check(JSON.stringify(overlayLines('a\nb\nc')) === '["a","b","c"]', 'three lines split');

  // --- overlayBounds: single line matches the historic draw semantics
  {
    const b = overlayBounds(ov({ x: 0.5, y: 0.5 }), 1000, 360, 1_000_000, measure);
    check(b !== null, 'active overlay yields bounds');
    // 'mm' at fontPx 24 = 24*0.5*2 = 24 px wide? measure('mm',24)=2*24*0.5=24.
    check(b !== null && b.width === 24, `width from the measurer (${b?.width})`);
    check(b !== null && Math.abs(b.height - 24 * 1.2) < 1e-9, 'height = 1.2 × fontPx');
    check(b !== null && Math.abs(b.left + b.width / 2 - 500) < 1e-9,
      'center-align: anchor sits at the horizontal middle');
    check(b !== null && Math.abs(b.top + b.height / 2 - 180) < 1e-9,
      'block vertically centered on the anchor (single line == historic draw)');
    check(b !== null && b.anchorX === 500 && b.anchorY === 180 && b.rotation === 0,
      'anchor + rotation carried for handle drawing');
  }

  // --- align semantics: left starts at the anchor, right ends at it
  {
    const left = overlayBounds(ov({ x: 0.5, align: 'left' }), 1000, 360, 1_000_000, measure);
    const right = overlayBounds(ov({ x: 0.5, align: 'right' }), 1000, 360, 1_000_000, measure);
    check(left !== null && left.left === 500, 'left-align: first px at the anchor');
    check(right !== null && Math.abs(right.left + right.width - 500) < 1e-9,
      'right-align: last px at the anchor');
  }

  // --- multi-line: width = widest line, height stacks, block stays centered
  {
    const b = overlayBounds(ov({ text: 'mmm\na', y: 0.5 }), 1000, 360, 5_000_000, measure);
    check(b !== null && b.width === 36, `width = widest line (${b?.width})`);
    check(b !== null && Math.abs(b.height - 2 * 24 * 1.2) < 1e-9, 'height = 2 × 1.2 × fontPx');
    check(b !== null && Math.abs(b.top + b.height / 2 - 180) < 1e-9,
      'multi-line block centered on the anchor');
  }

  // --- inactive (time) → null; fontSize scales with the output height
  check(overlayBounds(ov({ startUs: 2_000_000 }), 1000, 360, 1_000_000, measure) === null,
    'inactive overlay yields no bounds');
  {
    const big = overlayBounds(ov({ fontSize: 48 }), 1000, 720, 1_000_000, measure);
    check(big !== null && Math.abs(big.height - 48 * 2 * 1.2) < 1e-9,
      'fontPx scales with output height (360p reference)');
  }

  // --- overlayHitTest: inside/outside, topmost-first, rotation-aware
  {
    const overlays = [ov({ text: 'mmmm' }), ov({ text: 'mm' })];
    const hit = overlayHitTest(overlays, 500, 324, 1000, 360, 1_000_000, measure);
    check(hit === overlays[1], 'topmost (later in array) wins on overlap');
    check(overlayHitTest(overlays, 5, 5, 1000, 360, 1_000_000, measure) === null,
      'far-away point hits nothing');
    check(overlayHitTest([ov({ text: 'mm', startUs: 5_000_000 })], 500, 180, 1000, 360, 1_000_000, measure) === null,
      'inactive overlay is not hittable');
  }
  {
    // Rotated 90° clockwise: the text extends VERTICALLY from the anchor.
    // The demonstrative pair — a naive (unrotated-rect) test gets BOTH
    // wrong: (500,195) sits outside the unrotated rect's ±14.4 vertical
    // half-height but inside the rotated rect; (523,180) sits inside the
    // unrotated rect's ±24 horizontal half-width but outside the rotated.
    const rotated = [ov({ text: 'mmmm', x: 0.5, y: 0.5, rotation: 90 })];
    check(overlayHitTest(rotated, 500, 195, 1000, 360, 1_000_000, measure) !== null,
      'point inside the ROTATED rect hits (a naive rect test would miss it)');
    check(overlayHitTest(rotated, 523, 180, 1000, 360, 1_000_000, measure) === null,
      'point inside the UNROTATED rect misses (a naive rect test would hit it)');
  }

  // --- small click padding: a point just outside the glyphs still hits
  {
    const tight = [ov({ text: 'm', x: 0.5, y: 0.5 })];
    // 'm' spans x 494..506; a point 2 px past the edge is inside the 4 px pad.
    check(overlayHitTest(tight, 508, 180, 1000, 360, 1_000_000, measure) !== null,
      'hit-test carries a small click padding');
    check(overlayHitTest(tight, 515, 180, 1000, 360, 1_000_000, measure) === null,
      'beyond the padding the point misses');
  }

  console.log(failures === 0 ? 'OVERLAY GEOMETRY TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
