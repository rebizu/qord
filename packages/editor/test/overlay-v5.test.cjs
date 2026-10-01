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
function moveOverlay(overlays, index, delta) {
  const next = [...overlays];
  const target = index + delta;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length || delta === 0) {
    return next;
  }
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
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

// test/overlay-v5.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var baseOverlay = { text: "hi", startUs: 0, endUs: 1e6 };
async function main() {
  console.log("@qord/editor EDL v5 overlay tests");
  check(validateOverlays([{ ...baseOverlay, opacity: 0 }]).length === 0, "opacity 0 (invisible) validates");
  check(validateOverlays([{ ...baseOverlay, opacity: 1 }]).length === 0, "opacity 1 validates");
  check(validateOverlays([{ ...baseOverlay, opacity: 0.35 }]).length === 0, "fractional opacity validates");
  check(validateOverlays([{ ...baseOverlay }]).length === 0, "no opacity (default 1) validates \u2014 v3 compat");
  for (const bad of [-0.1, 1.5, Number.NaN]) {
    const problems = validateOverlays([{ ...baseOverlay, opacity: bad }]);
    check(problems.some((p) => p.includes("opacity")), `opacity ${bad} rejected with the field named`);
  }
  const wrongType = validateOverlays([{ ...baseOverlay, opacity: "ghost" }]);
  check(wrongType.some((p) => p.includes("opacity")), "non-numeric opacity rejected");
  {
    const edl = {
      lanes: { video: 1, audio: 1 },
      segments: [{
        lane: { kind: "audio", index: 0 },
        source: { kind: "recording", id: 1 },
        fromUs: 0,
        toUs: 5e6,
        startUs: 0,
        gain: 0.5,
        pan: -0.25
      }],
      overlays: [{ ...baseOverlay, opacity: 0.5 }]
    };
    check(
      validateEdl(edl, { "recording:1": 1e7 }).length === 0,
      "v2+v3+v4+v5 fields validate together"
    );
  }
  {
    const src = [{ id: "A" }, { id: "B" }, { id: "C" }];
    const up = moveOverlay(src, 1, 1);
    check(
      up.map((o) => o.id).join("") === "ACB",
      "move +1 (bring forward) swaps with the next"
    );
    const down = moveOverlay(src, 1, -1);
    check(
      down.map((o) => o.id).join("") === "BAC",
      "move \u22121 (send backward) swaps with the previous"
    );
    check(
      src.map((o) => o.id).join("") === "ABC",
      "the input array is not mutated (history snapshots stringify it)"
    );
    const top = moveOverlay(src, 0, 5);
    check(
      top.map((o) => o.id).join("") === "ABC",
      "delta beyond the top clamps in place"
    );
    const bottom = moveOverlay(src, 2, -5);
    check(
      bottom.map((o) => o.id).join("") === "ABC",
      "delta below the bottom clamps in place"
    );
    const same = moveOverlay(src, 9, 1);
    check(same.length === 3, "out-of-range index returns a same-length copy");
    check(moveOverlay([], 0, 1).length === 0, "empty overlays move nothing");
  }
  console.log(failures === 0 ? "EDL V5 TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
