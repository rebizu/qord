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
function isFiniteNonNegative(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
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
var ALIGNS = ["left", "center", "right"];
function validateOverlays(value) {
  const problems = [];
  if (!Array.isArray(value)) return ["overlays is not an array"];
  const overlays = value;
  for (const ov of overlays) {
    if (!ov || typeof ov !== "object") {
      problems.push("overlay is not an object");
      continue;
    }
    if (typeof ov.text !== "string" || ov.text.trim().length === 0) {
      problems.push("overlay text must be a non-empty string");
      continue;
    }
    if (!isFiniteNonNegative(ov.startUs) || !isFiniteNonNegative(ov.endUs) || ov.startUs >= ov.endUs) {
      problems.push(`overlay range invalid for '${ov.text.slice(0, 20)}'`);
      continue;
    }
    for (const field of ["x", "y"]) {
      const v = ov[field];
      if (v !== void 0 && !(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) {
        problems.push(`overlay ${field} must be a fraction in [0,1]`);
      }
    }
    if (ov.fontSize !== void 0 && !(typeof ov.fontSize === "number" && Number.isFinite(ov.fontSize) && ov.fontSize > 0)) {
      problems.push("overlay fontSize must be a positive number");
    }
    if (ov.color !== void 0 && typeof ov.color !== "string") {
      problems.push("overlay color must be a string");
    }
    if (ov.align !== void 0 && !ALIGNS.includes(ov.align)) {
      problems.push(`overlay align must be one of ${ALIGNS.join("/")}`);
    }
    if (ov.rotation !== void 0 && !(typeof ov.rotation === "number" && Number.isFinite(ov.rotation))) {
      problems.push("overlay rotation must be a finite number");
    }
    if (ov.fontFamily !== void 0 && typeof ov.fontFamily !== "string") {
      problems.push("overlay fontFamily must be a string");
    }
    if (ov.opacity !== void 0 && !(typeof ov.opacity === "number" && Number.isFinite(ov.opacity) && ov.opacity >= 0 && ov.opacity <= 1)) {
      problems.push("overlay opacity must be a fraction in [0,1]");
    }
    if (ov.maxWidth !== void 0 && !(typeof ov.maxWidth === "number" && Number.isFinite(ov.maxWidth) && ov.maxWidth >= 0.05 && ov.maxWidth <= 1)) {
      problems.push("overlay maxWidth must be a fraction in [0.05,1]");
    }
    if (ov.font !== void 0 && !(ov.font in OVERLAY_FONT_STACKS)) {
      problems.push(`overlay font must be one of ${Object.keys(OVERLAY_FONT_STACKS).join("/")}`);
    }
  }
  return problems;
}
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

// src/index.ts
function sourceKey(source) {
  return source.kind === "recording" ? `recording:${source.id}` : `clip:${source.shareId}`;
}
function isFiniteNonNegative2(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function validateEdl(value, sourceDurationsUs) {
  const problems = [];
  const edl = value;
  if (edl === null || typeof edl !== "object") return ["EDL is not an object"];
  if (!edl.lanes || typeof edl.lanes !== "object") return ["EDL has no lanes"];
  if (!Number.isInteger(edl.lanes.video) || edl.lanes.video < 0) problems.push("video lane count invalid");
  if (!Number.isInteger(edl.lanes.audio) || edl.lanes.audio < 0) problems.push("audio lane count invalid");
  if (!Array.isArray(edl.segments)) {
    problems.push("segments is not an array");
    return problems;
  }
  const occupied = /* @__PURE__ */ new Map();
  for (const seg of edl.segments) {
    if (!seg || typeof seg !== "object") {
      problems.push("segment is not an object");
      continue;
    }
    const laneKind = seg.lane?.kind;
    if (laneKind !== "video" && laneKind !== "audio") {
      problems.push("segment lane kind invalid");
      continue;
    }
    if (!Number.isInteger(seg.lane.index) || seg.lane.index < 0 || seg.lane.index >= edl.lanes[laneKind]) {
      problems.push(`lane index ${seg.lane?.index} beyond ${laneKind} lane count`);
      continue;
    }
    if (!seg.source || seg.source.kind !== "recording" && seg.source.kind !== "clip") {
      problems.push("segment source invalid");
      continue;
    }
    if (seg.source.kind === "recording" && !Number.isInteger(seg.source.id)) {
      problems.push("recording id invalid");
      continue;
    }
    if (seg.source.kind === "clip" && typeof seg.source.shareId !== "string") {
      problems.push("clip share id invalid");
      continue;
    }
    if (!isFiniteNonNegative2(seg.fromUs) || !isFiniteNonNegative2(seg.toUs) || !isFiniteNonNegative2(seg.startUs)) {
      problems.push("segment times must be non-negative finite numbers");
      continue;
    }
    if (seg.fromUs >= seg.toUs) {
      problems.push("empty or reversed trim (fromUs >= toUs)");
      continue;
    }
    const span = seg.toUs - seg.fromUs;
    for (const [field, value2] of [["fadeInUs", seg.fadeInUs], ["fadeOutUs", seg.fadeOutUs]]) {
      if (value2 === void 0) continue;
      if (!isFiniteNonNegative2(value2) || value2 > span) {
        problems.push(`${field} must be within the segment span`);
      } else if (seg.fadeInUs !== void 0 && seg.fadeOutUs !== void 0 && seg.fadeInUs + seg.fadeOutUs > span) {
        problems.push("fadeIn + fadeOut exceed the segment span");
      }
    }
    for (const [field, value2, lo, hi] of [
      ["gain", seg.gain, 0, 2],
      ["pan", seg.pan, -1, 1]
    ]) {
      if (value2 === void 0) continue;
      if (typeof value2 !== "number" || !Number.isFinite(value2) || value2 < lo || value2 > hi) {
        problems.push(`${field} must be a finite number in [${lo}, ${hi}]`);
      }
    }
    const duration = sourceDurationsUs[sourceKey(seg.source)];
    if (duration !== void 0 && seg.toUs > duration) {
      problems.push(`trim beyond source duration (${seg.source.kind})`);
      continue;
    }
    const laneKey = `${laneKind}:${seg.lane.index}`;
    let overlapUs = 0;
    for (const other of occupied.get(laneKey) ?? []) {
      const otherEnd = other.startUs + (other.toUs - other.fromUs);
      if (seg.startUs < otherEnd && other.startUs < seg.startUs + (seg.toUs - seg.fromUs)) {
        overlapUs = Math.max(overlapUs, otherEnd - seg.startUs);
      }
    }
    const declared = seg.transition?.kind === "crossfade" && isFiniteNonNegative2(seg.transition.us) ? seg.transition.us : 0;
    if (seg.transition !== void 0 && (seg.transition.kind !== "crossfade" || declared <= 0)) {
      problems.push("unknown transition kind");
    }
    if (overlapUs > declared) {
      problems.push(`segments overlap on ${laneKey} (declared crossfade ${declared} \xB5s < overlap ${overlapUs} \xB5s)`);
    }
    if (declared > 0 && declared > seg.toUs - seg.fromUs) {
      problems.push("crossfade longer than the incoming segment");
    }
    occupied.set(laneKey, [...occupied.get(laneKey) ?? [], seg]);
  }
  if (edl.overlays !== void 0) {
    problems.push(...validateOverlays(edl.overlays));
  }
  return problems;
}

// test/wrap-font.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var measure = (line) => line.length * 10;
async function main() {
  console.log("@qord/editor wrap+font tests");
  {
    const lines = wrapOverlayText("The quick brown fox", 210, 20, "sans-serif", measure);
    check(
      lines.length === 1 && lines[0] === "The quick brown fox",
      `fits on one line at 210px (${JSON.stringify(lines)})`
    );
  }
  {
    const lines = wrapOverlayText("The quick brown fox", 100, 20, "sans-serif", measure);
    check(
      lines.length === 2 && lines[0] === "The quick" && lines[1] === "brown fox",
      `greedy two-line wrap (${JSON.stringify(lines)})`
    );
    check(lines.join(" ") === "The quick brown fox", "wrapped lines rejoin to the original text");
  }
  {
    const lines = wrapOverlayText("The quick", 60, 20, "sans-serif", measure);
    check(
      lines.length === 2 && lines[0] === "The" && lines[1] === "quick",
      `tight width wraps word-per-line (${JSON.stringify(lines)})`
    );
  }
  {
    const lines = wrapOverlayText("tiny extraordinarily huge", 100, 20, "sans-serif", measure);
    check(lines.includes("extraordinarily"), "the oversized word survives on its own line");
    check(lines[0] === "tiny", "words before it pack greedily");
  }
  {
    const lines = wrapOverlayText("a b\nc d", 1e3, 20, "sans-serif", measure);
    check(
      lines.length === 2 && lines[0] === "a b" && lines[1] === "c d",
      "newline hard-breaks even with a huge maxWidth"
    );
  }
  {
    const ov = {
      text: "aaa bbb",
      startUs: 0,
      endUs: 1e6,
      x: 0.5,
      y: 0.5,
      maxWidth: 0.5
      // half the 640px canvas = 320px = 32 chars: one line
    };
    const wide = overlayBounds(ov, 640, 360, 0, measure);
    check(wide !== null && wide.lines.length === 1, "wide max keeps one line");
    const narrow = overlayBounds({ ...ov, maxWidth: 0.2 }, 640, 360, 0, measure);
    const tighter = overlayBounds({ ...ov, maxWidth: 0.05 }, 640, 360, 0, measure);
    check(
      tighter !== null && tighter.lines.length === 2 && tighter.lines[0].text === "aaa",
      `tight max wraps the bounds (${JSON.stringify(tighter?.lines.map((l) => l.text))})`
    );
    check(narrow !== null && narrow.lines.length === 1, "the 0.2 case stays one line");
  }
  check(OVERLAY_FONT_STACKS.sans === "sans-serif", "sans \u2192 sans-serif");
  check(OVERLAY_FONT_STACKS.serif === "Georgia, serif", "serif \u2192 Georgia stack");
  check(OVERLAY_FONT_STACKS.mono === "monospace", "mono \u2192 monospace");
  check(validateOverlays([{ text: "x", startUs: 0, endUs: 1, maxWidth: 0.05 }]).length === 0, "maxWidth 0.05 validates");
  check(validateOverlays([{ text: "x", startUs: 0, endUs: 1, maxWidth: 1 }]).length === 0, "maxWidth 1 validates");
  check(validateOverlays([{ text: "x", startUs: 0, endUs: 1, font: "mono" }]).length === 0, "font mono validates");
  for (const bad of [0.04, 1.01, Number.NaN]) {
    const p = validateOverlays([{ text: "x", startUs: 0, endUs: 1, maxWidth: bad }]);
    check(p.some((s) => s.includes("maxWidth")), `maxWidth ${bad} rejected`);
  }
  {
    const p = validateOverlays([{ text: "x", startUs: 0, endUs: 1, font: "comic" }]);
    check(p.some((s) => s.includes("font")), "unknown font key rejected");
  }
  check(validateOverlays([{ text: "x", startUs: 0, endUs: 1 }]).length === 0, "absent fields \u2014 v3 compat");
  {
    const problems = validateEdl({
      lanes: { video: 1, audio: 0 },
      segments: [],
      overlays: [{ text: "wrapped", startUs: 0, endUs: 2e6, maxWidth: 0.5, font: "serif", opacity: 0.9 }]
    }, {});
    check(problems.length === 0, `v5 stack (wrap+font+opacity) validates in an EDL (${problems.join("; ")})`);
  }
  console.log(failures === 0 ? "WRAP+FONT TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
