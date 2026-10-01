// @qord/editor overlay-snap tests (editor-qol_20261001 phase 4): the
// drag-snap math — canvas edges/centers + peer-overlay bounds lines, px
// threshold, active-guide reporting. Framework-free: boxes in, snapped
// anchor + guides out.
import { snapOverlayPosition, type SnapBox } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const CANVAS = { w: 640, h: 360 };

function box(x: number, y: number, w = 80, h = 24): SnapBox {
  return { x, y, w, h };
}

async function main(): Promise<number> {
  console.log('@qord/editor overlay snap tests');

  // --- peer-edge snap: the dragged box's LEFT edge snaps to a peer's
  //     left edge within the threshold; the guide names the line.
  {
    const peer = box(100, 50);
    const out = snapOverlayPosition(
      { x: 98, y: 50 }, box(98, 50), [peer], CANVAS.w, CANVAS.h, 8);
    check(out.x === 100, `left edge 98 snaps to peer 100 (got ${out.x})`);
    check(out.y === 50, 'y value unchanged (aligned peer tops → zero shift)');
    check(out.guides.x.length === 1 && out.guides.x[0] === 100, 'one active x guide at 100');
    check(out.guides.y.length === 1 && out.guides.y[0] === 50,
      'aligned peer tops report the y guide (zero shift is still a snap)');
  }

  // --- nearest target wins; the other peer stays unsnapped.
  {
    const peers = [box(95, 50), box(104, 120)];
    const out = snapOverlayPosition({ x: 98, y: 50 }, box(98, 50), peers, CANVAS.w, CANVAS.h, 8);
    check(out.x === 95, `nearest target 95 wins over 104 (got ${out.x})`);
    check(out.guides.x[0] === 95, 'guide reports the winning line');
  }

  // --- center and right-edge references also snap (not just left).
  {
    const peer = box(300, 50, 80, 24); // left 300, center 340, right 380
    const out = snapOverlayPosition(
      { x: 262, y: 50 }, box(262, 50), [peer], CANVAS.w, CANVAS.h, 8);
    // Two references are Δ2 from a target (center 302→300, right 342→340):
    // the smallest-shift wins and the guide names its line.
    check(out.x === 260, `a Δ2 snap applies (got ${out.x})`);
    check(out.guides.x.length === 1 && (out.guides.x[0] === 300 || out.guides.x[0] === 340),
      'the guide names the winning line');
  }

  // --- canvas lines: center-x/center-y and edges are always candidates.
  {
    const out = snapOverlayPosition(
      { x: 318, y: 50 }, box(318, 50), [], CANVAS.w, CANVAS.h, 8);
    check(out.x === 320, `dragged center snaps to canvas center-x (got ${out.x})`);
    check(out.guides.x[0] === 320, 'guide at canvas center 320');
    const left = snapOverlayPosition(
      { x: 3, y: 50 }, box(3, 50), [], CANVAS.w, CANVAS.h, 8);
    check(left.x === 0, `left edge snaps to canvas x=0 (got ${left.x})`);
    check(left.guides.x[0] === 0, 'guide at canvas edge 0');
  }

  // --- canvas center-y: dragged vertical center snaps.
  {
    const out = snapOverlayPosition(
      { x: 50, y: 172 }, box(50, 172), [], CANVAS.w, CANVAS.h, 8);
    check(out.y === 168, `y snaps so the box center hits 180 (got ${out.y})`);
    check(out.guides.y[0] === 180, 'y guide at canvas center 180');
  }

  // --- outside every threshold: identity, no guides.
  {
    const peer = box(300, 50);
    const out = snapOverlayPosition(
      { x: 200, y: 250 }, box(200, 250), [peer], CANVAS.w, CANVAS.h, 8);
    check(out.x === 200 && out.y === 250, 'no near target → identity');
    check(out.guides.x.length === 0 && out.guides.y.length === 0, 'no active guides');
  }

  // --- threshold 0: only exact matches snap.
  {
    const peer = box(100, 50);
    const out = snapOverlayPosition(
      { x: 100, y: 50 }, box(100, 50), [peer], CANVAS.w, CANVAS.h, 0);
    check(out.x === 100 && out.guides.x.length === 1, 'exact match snaps at threshold 0');
    const near = snapOverlayPosition(
      { x: 101, y: 50 }, box(101, 50), [peer], CANVAS.w, CANVAS.h, 0);
    check(near.x === 101 && near.guides.x.length === 0, 'off-by-one does not snap at threshold 0');
  }

  // --- y edges/centers of peers snap the same way.
  {
    const peer = box(50, 200);
    const out = snapOverlayPosition(
      { x: 50, y: 197 }, box(50, 197), [peer], CANVAS.w, CANVAS.h, 8);
    check(out.y === 200, `y snaps to the peer's top (got ${out.y})`);
    check(out.guides.y.length === 1 && out.guides.y[0] === 200, 'y guide at 200');
  }

  console.log(failures === 0 ? 'OVERLAY SNAP TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
