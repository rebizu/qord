"use strict";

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

// src/overlays.ts
var OVERLAY_FONT_STACKS = {
  sans: "sans-serif",
  serif: "Georgia, serif",
  mono: "monospace"
};
var OVERLAY_DEFAULTS = {
  x: 0.5,
  y: 0.9,
  fontSize: 24,
  color: "#ffffff",
  align: "center",
  rotation: 0,
  fontFamily: "sans-serif"
};
function wrapOverlayText(text, maxWidthPx, fontPx, fontFamily, measure2) {
  const out = [];
  for (const segment of text.split("\n")) {
    const words = segment.split(" ");
    let line = "";
    for (const word of words) {
      const candidate = line === "" ? word : `${line} ${word}`;
      if (measure2(candidate, fontPx, fontFamily) <= maxWidthPx || line === "") {
        line = candidate;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}
var REF_HEIGHT = 360;
var OVERLAY_LINE_HEIGHT = 1.2;
function overlayLines(text) {
  return text.split("\n");
}
function overlayLayout(overlay, width, height, us) {
  if (us < overlay.startUs || us >= overlay.endUs) return null;
  const scale = height / REF_HEIGHT;
  return {
    text: overlay.text,
    x: (overlay.x ?? OVERLAY_DEFAULTS.x) * width,
    y: (overlay.y ?? OVERLAY_DEFAULTS.y) * height,
    fontPx: (overlay.fontSize ?? OVERLAY_DEFAULTS.fontSize) * scale,
    color: overlay.color ?? OVERLAY_DEFAULTS.color,
    align: overlay.align ?? OVERLAY_DEFAULTS.align,
    rotation: overlay.rotation ?? OVERLAY_DEFAULTS.rotation,
    // EDL v5: the palette key resolves to a fixed stack; a direct
    // fontFamily (legacy/direct) wins when both are present.
    fontFamily: overlay.fontFamily ?? (overlay.font !== void 0 ? OVERLAY_FONT_STACKS[overlay.font] : void 0) ?? OVERLAY_DEFAULTS.fontFamily
  };
}
function overlayBounds(overlay, width, height, us, measure2) {
  const lay = overlayLayout(overlay, width, height, us);
  if (lay === null) return null;
  const lines = overlay.maxWidth !== void 0 ? wrapOverlayText(lay.text, overlay.maxWidth * width, lay.fontPx, lay.fontFamily, measure2) : overlayLines(lay.text);
  const lineHeightPx = lay.fontPx * OVERLAY_LINE_HEIGHT;
  const blockHeight = lines.length * lineHeightPx;
  const laid = lines.map((text, i) => ({
    text,
    centerY: (i + 0.5) * lineHeightPx,
    width: measure2(text, lay.fontPx, lay.fontFamily)
  }));
  const blockWidth = laid.reduce((max, l) => Math.max(max, l.width), 0);
  const left = lay.align === "left" ? lay.x : lay.align === "right" ? lay.x - blockWidth : lay.x - blockWidth / 2;
  return {
    left,
    top: lay.y - blockHeight / 2,
    width: blockWidth,
    height: blockHeight,
    anchorX: lay.x,
    anchorY: lay.y,
    rotation: lay.rotation,
    lines: laid
  };
}
function overlayHitTest(overlays, px, py, width, height, us, measure2) {
  const PAD = 4;
  for (let i = overlays.length - 1; i >= 0; i--) {
    const b = overlayBounds(overlays[i], width, height, us, measure2);
    if (b === null) continue;
    const dx = px - b.anchorX;
    const dy = py - b.anchorY;
    const rad = -b.rotation * Math.PI / 180;
    const u = dx * Math.cos(rad) - dy * Math.sin(rad);
    const v = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (u >= b.left - b.anchorX - PAD && u <= b.left - b.anchorX + b.width + PAD && v >= b.top - b.anchorY - PAD && v <= b.top - b.anchorY + b.height + PAD) {
      return overlays[i];
    }
  }
  return null;
}

// test/overlay-geometry.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var measure = (line, fontPx) => line.length * fontPx * 0.5;
function ov(patch) {
  return { text: "mm", startUs: 0, endUs: 1e7, ...patch };
}
function main() {
  console.log("@qord/editor overlay geometry:");
  check(JSON.stringify(overlayLines("ab")) === '["ab"]', "single line stays single");
  check(JSON.stringify(overlayLines("a\nb")) === '["a","b"]', "two lines split on \\n");
  check(JSON.stringify(overlayLines("a\n\nb")) === '["a","","b"]', "empty middle line is kept");
  check(JSON.stringify(overlayLines("a\nb\nc")) === '["a","b","c"]', "three lines split");
  {
    const b = overlayBounds(ov({ x: 0.5, y: 0.5 }), 1e3, 360, 1e6, measure);
    check(b !== null, "active overlay yields bounds");
    check(b !== null && b.width === 24, `width from the measurer (${b?.width})`);
    check(b !== null && Math.abs(b.height - 24 * 1.2) < 1e-9, "height = 1.2 \xD7 fontPx");
    check(
      b !== null && Math.abs(b.left + b.width / 2 - 500) < 1e-9,
      "center-align: anchor sits at the horizontal middle"
    );
    check(
      b !== null && Math.abs(b.top + b.height / 2 - 180) < 1e-9,
      "block vertically centered on the anchor (single line == historic draw)"
    );
    check(
      b !== null && b.anchorX === 500 && b.anchorY === 180 && b.rotation === 0,
      "anchor + rotation carried for handle drawing"
    );
  }
  {
    const left = overlayBounds(ov({ x: 0.5, align: "left" }), 1e3, 360, 1e6, measure);
    const right = overlayBounds(ov({ x: 0.5, align: "right" }), 1e3, 360, 1e6, measure);
    check(left !== null && left.left === 500, "left-align: first px at the anchor");
    check(
      right !== null && Math.abs(right.left + right.width - 500) < 1e-9,
      "right-align: last px at the anchor"
    );
  }
  {
    const b = overlayBounds(ov({ text: "mmm\na", y: 0.5 }), 1e3, 360, 5e6, measure);
    check(b !== null && b.width === 36, `width = widest line (${b?.width})`);
    check(b !== null && Math.abs(b.height - 2 * 24 * 1.2) < 1e-9, "height = 2 \xD7 1.2 \xD7 fontPx");
    check(
      b !== null && Math.abs(b.top + b.height / 2 - 180) < 1e-9,
      "multi-line block centered on the anchor"
    );
  }
  check(
    overlayBounds(ov({ startUs: 2e6 }), 1e3, 360, 1e6, measure) === null,
    "inactive overlay yields no bounds"
  );
  {
    const big = overlayBounds(ov({ fontSize: 48 }), 1e3, 720, 1e6, measure);
    check(
      big !== null && Math.abs(big.height - 48 * 2 * 1.2) < 1e-9,
      "fontPx scales with output height (360p reference)"
    );
  }
  {
    const overlays = [ov({ text: "mmmm" }), ov({ text: "mm" })];
    const hit = overlayHitTest(overlays, 500, 324, 1e3, 360, 1e6, measure);
    check(hit === overlays[1], "topmost (later in array) wins on overlap");
    check(
      overlayHitTest(overlays, 5, 5, 1e3, 360, 1e6, measure) === null,
      "far-away point hits nothing"
    );
    check(
      overlayHitTest([ov({ text: "mm", startUs: 5e6 })], 500, 180, 1e3, 360, 1e6, measure) === null,
      "inactive overlay is not hittable"
    );
  }
  {
    const rotated = [ov({ text: "mmmm", x: 0.5, y: 0.5, rotation: 90 })];
    check(
      overlayHitTest(rotated, 500, 195, 1e3, 360, 1e6, measure) !== null,
      "point inside the ROTATED rect hits (a naive rect test would miss it)"
    );
    check(
      overlayHitTest(rotated, 523, 180, 1e3, 360, 1e6, measure) === null,
      "point inside the UNROTATED rect misses (a naive rect test would hit it)"
    );
  }
  {
    const tight = [ov({ text: "m", x: 0.5, y: 0.5 })];
    check(
      overlayHitTest(tight, 508, 180, 1e3, 360, 1e6, measure) !== null,
      "hit-test carries a small click padding"
    );
    check(
      overlayHitTest(tight, 515, 180, 1e3, 360, 1e6, measure) === null,
      "beyond the padding the point misses"
    );
  }
  console.log(failures === 0 ? "OVERLAY GEOMETRY TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
