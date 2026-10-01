// @qord/editor EDL v5 wrap+font tests (editor-qol_20261001 phase 5):
// greedy word-wrap at a maxWidth fraction (via the injected measurer),
// the fixed font palette → canvas stacks, and validation — additive over
// v3/v4. All lengths px at the laid-out font size.
import {
  OVERLAY_FONT_STACKS,
  overlayBounds,
  validateEdl,
  validateOverlays,
  wrapOverlayText,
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

/** Stub measurer: every character is exactly 10 px. */
const measure = (line: string) => line.length * 10;

async function main(): Promise<number> {
  console.log('@qord/editor wrap+font tests');

  // --- greedy wrap: pack as many words as fit, preserve order.
  {
    const lines = wrapOverlayText('The quick brown fox', 210, 20, 'sans-serif', measure);
    // 210 px = 21 chars per line: 'The quick' (9ch=90 +2 spaces… greedy by words:
    // The(3) quick(5) brown(5) fox(3); 'The quick' = 3+1+5 = 9ch = 90 ≤ 210;
    // 'The quick brown' = 15ch = 150 ≤ 210; '+ fox' = 19ch = 190 ≤ 210 → ONE line.
    check(lines.length === 1 && lines[0] === 'The quick brown fox',
      `fits on one line at 210px (${JSON.stringify(lines)})`);
  }
  {
    const lines = wrapOverlayText('The quick brown fox', 100, 20, 'sans-serif', measure);
    // 100px = 10 chars: 'The quick' (9ch) fits; 'brown fox' (9ch) fits.
    check(lines.length === 2 && lines[0] === 'The quick' && lines[1] === 'brown fox',
      `greedy two-line wrap (${JSON.stringify(lines)})`);
    check(lines.join(' ') === 'The quick brown fox', 'wrapped lines rejoin to the original text');
  }
  {
    // 60px = 6 chars: 'The' fits with nothing more (3+1+5 > 6).
    const lines = wrapOverlayText('The quick', 60, 20, 'sans-serif', measure);
    check(lines.length === 2 && lines[0] === 'The' && lines[1] === 'quick',
      `tight width wraps word-per-line (${JSON.stringify(lines)})`);
  }

  // --- a word wider than the max gets its own line (never dropped/looped).
  {
    const lines = wrapOverlayText('tiny extraordinarily huge', 100, 20, 'sans-serif', measure);
    check(lines.includes('extraordinarily'), 'the oversized word survives on its own line');
    check(lines[0] === 'tiny', 'words before it pack greedily');
  }

  // --- explicit \n stays a hard break under wrap.
  {
    const lines = wrapOverlayText('a b\nc d', 1000, 20, 'sans-serif', measure);
    check(lines.length === 2 && lines[0] === 'a b' && lines[1] === 'c d',
      'newline hard-breaks even with a huge maxWidth');
  }

  // --- bounds consume the wrapped lines (width = widest line).
  {
    const ov: TextOverlay = {
      text: 'aaa bbb', startUs: 0, endUs: 1_000_000, x: 0.5, y: 0.5,
      maxWidth: 0.5, // half the 640px canvas = 320px = 32 chars: one line
    };
    const wide = overlayBounds(ov, 640, 360, 0, measure);
    check(wide !== null && wide.lines.length === 1, 'wide max keeps one line');
    const narrow = overlayBounds({ ...ov, maxWidth: 0.2 }, 640, 360, 0, measure);
    // 0.2 × 640 = 128px = 12.8 chars → 'aaa' / 'bbb' (7ch would fit… 3+1+3=7 ≤12.8 → ONE line 'aaa bbb' = 70px!) → use tighter: 0.05 × 640 = 32px = 3.2 chars.
    const tighter = overlayBounds({ ...ov, maxWidth: 0.05 }, 640, 360, 0, measure);
    check(tighter !== null && tighter.lines.length === 2 && tighter.lines[0]!.text === 'aaa',
      `tight max wraps the bounds (${JSON.stringify(tighter?.lines.map((l) => l.text))})`);
    check(narrow !== null && narrow.lines.length === 1, 'the 0.2 case stays one line');
    void wide;
  }

  // --- font palette: fixed stacks, deterministic mapping.
  check(OVERLAY_FONT_STACKS.sans === 'sans-serif', 'sans → sans-serif');
  check(OVERLAY_FONT_STACKS.serif === 'Georgia, serif', 'serif → Georgia stack');
  check(OVERLAY_FONT_STACKS.mono === 'monospace', 'mono → monospace');

  // --- validation: maxWidth fraction bounds; font palette keys.
  check(validateOverlays([{ text: 'x', startUs: 0, endUs: 1, maxWidth: 0.05 }]).length === 0, 'maxWidth 0.05 validates');
  check(validateOverlays([{ text: 'x', startUs: 0, endUs: 1, maxWidth: 1 }]).length === 0, 'maxWidth 1 validates');
  check(validateOverlays([{ text: 'x', startUs: 0, endUs: 1, font: 'mono' }]).length === 0, 'font mono validates');
  for (const bad of [0.04, 1.01, Number.NaN]) {
    const p = validateOverlays([{ text: 'x', startUs: 0, endUs: 1, maxWidth: bad }]);
    check(p.some((s) => s.includes('maxWidth')), `maxWidth ${bad} rejected`);
  }
  {
    const p = validateOverlays([{ text: 'x', startUs: 0, endUs: 1, font: 'comic' }]);
    check(p.some((s) => s.includes('font')), 'unknown font key rejected');
  }
  check(validateOverlays([{ text: 'x', startUs: 0, endUs: 1 }]).length === 0, 'absent fields — v3 compat');

  // --- integration through validateEdl.
  {
    const problems = validateEdl({
      lanes: { video: 1, audio: 0 },
      segments: [],
      overlays: [{ text: 'wrapped', startUs: 0, endUs: 2_000_000, maxWidth: 0.5, font: 'serif', opacity: 0.9 }],
    }, {});
    check(problems.length === 0, `v5 stack (wrap+font+opacity) validates in an EDL (${problems.join('; ')})`);
  }

  console.log(failures === 0 ? 'WRAP+FONT TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
