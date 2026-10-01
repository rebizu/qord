"use strict";

// src/snap.ts
function bestTarget(ref, targets, threshold) {
  let best = null;
  let bestDist = Infinity;
  for (const t of targets) {
    const dist = Math.abs(ref - t);
    if (dist <= threshold && dist < bestDist) {
      best = { shift: t - ref, guide: t };
      bestDist = dist;
    }
  }
  return best;
}
function snapOverlayPosition(anchor, box2, others, width, height, threshold) {
  const xTargets = [0, width / 2, width];
  const yTargets = [0, height / 2, height];
  for (const o of others) {
    xTargets.push(o.x, o.x + o.w / 2, o.x + o.w);
    yTargets.push(o.y, o.y + o.h / 2, o.y + o.h);
  }
  const refsX = [box2.x, box2.x + box2.w / 2, box2.x + box2.w];
  const refsY = [box2.y, box2.y + box2.h / 2, box2.y + box2.h];
  let xShift = 0;
  let yShift = 0;
  const guides = { x: [], y: [] };
  const bestX = refsX.map((ref) => bestTarget(ref, xTargets, threshold)).filter((b) => b !== null).sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
  if (bestX) {
    xShift = bestX.shift;
    guides.x.push(bestX.guide);
  }
  const bestY = refsY.map((ref) => bestTarget(ref, yTargets, threshold)).filter((b) => b !== null).sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
  if (bestY) {
    yShift = bestY.shift;
    guides.y.push(bestY.guide);
  }
  return { x: anchor.x + xShift, y: anchor.y + yShift, guides };
}

// src/export.ts
var QOV_END_MARKER = new Uint8Array([
  255,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0
]);

// test/snap-overlay.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var CANVAS = { w: 640, h: 360 };
function box(x, y, w = 80, h = 24) {
  return { x, y, w, h };
}
async function main() {
  console.log("@qord/editor overlay snap tests");
  {
    const peer = box(100, 50);
    const out = snapOverlayPosition(
      { x: 98, y: 50 },
      box(98, 50),
      [peer],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.x === 100, `left edge 98 snaps to peer 100 (got ${out.x})`);
    check(out.y === 50, "y value unchanged (aligned peer tops \u2192 zero shift)");
    check(out.guides.x.length === 1 && out.guides.x[0] === 100, "one active x guide at 100");
    check(
      out.guides.y.length === 1 && out.guides.y[0] === 50,
      "aligned peer tops report the y guide (zero shift is still a snap)"
    );
  }
  {
    const peers = [box(95, 50), box(104, 120)];
    const out = snapOverlayPosition({ x: 98, y: 50 }, box(98, 50), peers, CANVAS.w, CANVAS.h, 8);
    check(out.x === 95, `nearest target 95 wins over 104 (got ${out.x})`);
    check(out.guides.x[0] === 95, "guide reports the winning line");
  }
  {
    const peer = box(300, 50, 80, 24);
    const out = snapOverlayPosition(
      { x: 262, y: 50 },
      box(262, 50),
      [peer],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.x === 260, `a \u03942 snap applies (got ${out.x})`);
    check(
      out.guides.x.length === 1 && (out.guides.x[0] === 300 || out.guides.x[0] === 340),
      "the guide names the winning line"
    );
  }
  {
    const out = snapOverlayPosition(
      { x: 318, y: 50 },
      box(318, 50),
      [],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.x === 320, `dragged center snaps to canvas center-x (got ${out.x})`);
    check(out.guides.x[0] === 320, "guide at canvas center 320");
    const left = snapOverlayPosition(
      { x: 3, y: 50 },
      box(3, 50),
      [],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(left.x === 0, `left edge snaps to canvas x=0 (got ${left.x})`);
    check(left.guides.x[0] === 0, "guide at canvas edge 0");
  }
  {
    const out = snapOverlayPosition(
      { x: 50, y: 172 },
      box(50, 172),
      [],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.y === 168, `y snaps so the box center hits 180 (got ${out.y})`);
    check(out.guides.y[0] === 180, "y guide at canvas center 180");
  }
  {
    const peer = box(300, 50);
    const out = snapOverlayPosition(
      { x: 200, y: 250 },
      box(200, 250),
      [peer],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.x === 200 && out.y === 250, "no near target \u2192 identity");
    check(out.guides.x.length === 0 && out.guides.y.length === 0, "no active guides");
  }
  {
    const peer = box(100, 50);
    const out = snapOverlayPosition(
      { x: 100, y: 50 },
      box(100, 50),
      [peer],
      CANVAS.w,
      CANVAS.h,
      0
    );
    check(out.x === 100 && out.guides.x.length === 1, "exact match snaps at threshold 0");
    const near = snapOverlayPosition(
      { x: 101, y: 50 },
      box(101, 50),
      [peer],
      CANVAS.w,
      CANVAS.h,
      0
    );
    check(near.x === 101 && near.guides.x.length === 0, "off-by-one does not snap at threshold 0");
  }
  {
    const peer = box(50, 200);
    const out = snapOverlayPosition(
      { x: 50, y: 197 },
      box(50, 197),
      [peer],
      CANVAS.w,
      CANVAS.h,
      8
    );
    check(out.y === 200, `y snaps to the peer's top (got ${out.y})`);
    check(out.guides.y.length === 1 && out.guides.y[0] === 200, "y guide at 200");
  }
  console.log(failures === 0 ? "OVERLAY SNAP TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
