"use strict";

// src/export.ts
function renderPlan(edl, fps) {
  const durationUs = maxEndUs(edl);
  const frameCount = Math.max(0, Math.ceil(durationUs / 1e6 * fps));
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const us = Math.round(i * 1e6 / fps);
    const layers = segmentsActiveAt(edl, us).filter((seg) => seg.lane.kind === "video").slice().sort((a, b) => a.lane.index - b.lane.index).map((segment) => ({
      segment,
      sourceUs: segment.fromUs + (us - segment.startUs),
      alpha: layerAlpha(segment, us)
    }));
    frames.push({ us, layers, overlays: overlaysActiveAt(edl, us) });
  }
  return frames;
}
function layerAlpha(seg, us) {
  let alpha = 1;
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  if (seg.fadeInUs !== void 0 && seg.fadeInUs > 0) {
    alpha *= Math.max(0, Math.min(1, rel / seg.fadeInUs));
  }
  if (seg.fadeOutUs !== void 0 && seg.fadeOutUs > 0) {
    alpha *= Math.max(0, Math.min(1, (span - rel) / seg.fadeOutUs));
  }
  if (seg.transition?.kind === "crossfade" && seg.transition.us > 0) {
    alpha *= Math.max(0, Math.min(1, (us - seg.startUs) / seg.transition.us));
  }
  return alpha;
}
function maxEndUs(edl) {
  const segmentEnd = edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
  return (edl.overlays ?? []).reduce((max, ov) => Math.max(max, ov.endUs), segmentEnd);
}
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
function overlaysActiveAt(edl, us) {
  return (edl.overlays ?? []).filter((ov) => us >= ov.startUs && us < ov.endUs);
}
var REF_HEIGHT = 360;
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
function truncateLabel(label, maxChars) {
  if (label.length <= maxChars) return label;
  if (maxChars <= 1) return "\u2026";
  return label.slice(0, maxChars - 1) + "\u2026";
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
function segmentsActiveAt(edl, us) {
  return edl.segments.filter((seg) => {
    let endUs = seg.startUs + (seg.toUs - seg.fromUs);
    for (const follower of edl.segments) {
      if (follower === seg || follower.lane.kind !== seg.lane.kind || follower.lane.index !== seg.lane.index) continue;
      if (follower.transition?.kind !== "crossfade") continue;
      const followerOverlap = follower.startUs < endUs ? endUs - follower.startUs : 0;
      if (followerOverlap <= 0 || followerOverlap > follower.transition.us) continue;
      endUs = Math.max(endUs, follower.startUs + follower.transition.us);
    }
    return us >= seg.startUs && us < endUs;
  });
}

// test/overlays.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var baseEdl = {
  lanes: { video: 1, audio: 0 },
  segments: []
};
function main() {
  console.log("@qord/editor overlays (EDL v3):");
  check(validateEdl(baseEdl, {}).length === 0, "v2 EDL without overlays validates");
  const good = { text: "hello", startUs: 0, endUs: 1e6 };
  check(validateEdl({ ...baseEdl, overlays: [good] }, {}).length === 0, "minimal overlay validates (defaults implied)");
  const problemsFor = (overlays) => validateEdl({ ...baseEdl, overlays }, {});
  check(problemsFor("nope").some((p) => p.includes("overlays")), "non-array overlays rejected");
  check(problemsFor([{ ...good, text: "" }]).some((p) => p.includes("text")), "empty text rejected");
  check(problemsFor([{ ...good, text: 42 }]).some((p) => p.includes("text")), "non-string text rejected");
  check(
    problemsFor([{ ...good, startUs: 2e6, endUs: 1e6 }]).some((p) => p.includes("range")),
    "reversed overlay range rejected"
  );
  check(problemsFor([{ ...good, x: 1.5 }]).some((p) => p.includes("x")), "x beyond 1 rejected");
  check(problemsFor([{ ...good, y: -0.1 }]).some((p) => p.includes("y")), "negative y rejected");
  check(problemsFor([{ ...good, fontSize: 0 }]).some((p) => p.includes("fontSize")), "non-positive fontSize rejected");
  check(problemsFor([{ ...good, align: "middle" }]).some((p) => p.includes("align")), "unknown align rejected");
  check(problemsFor([{ ...good, rotation: 90 }]).length === 0, "rotation 90 valid");
  check(problemsFor([{ ...good, color: "#fff", fontFamily: "monospace" }]).length === 0, "color/fontFamily valid");
  const edl = {
    ...baseEdl,
    overlays: [
      { text: "bottom", startUs: 0, endUs: 2e6 },
      { text: "top", startUs: 1e6, endUs: 3e6 }
    ]
  };
  check(overlaysActiveAt(edl, 5e5).length === 1, "one overlay active early");
  check(overlaysActiveAt(edl, 15e5).length === 2, "two overlays active mid");
  check(overlaysActiveAt(edl, 25e5).length === 1, "one overlay active late");
  check(overlaysActiveAt(edl, 35e5).length === 0, "none active after end");
  const lay = overlayLayout({ text: "t", startUs: 0, endUs: 1e6 }, 640, 360, 5e5);
  check(lay !== null && lay.x === 320 && lay.y === 324, `default anchor is centered near the bottom (${lay?.x},${lay?.y})`);
  check(lay !== null && lay.fontPx === 24, "default fontSize is 24 px at 360p reference");
  const left = overlayLayout({ text: "t", startUs: 0, endUs: 1e6, x: 0.25, y: 0.5, align: "left", fontSize: 48 }, 1280, 720, 0);
  check(left !== null && left.x === 320 && left.y === 360, "fractions map to output pixels");
  check(left !== null && left.fontPx === 96, "fontSize scales with output height (48 @360p ref \u2192 96 @720p)");
  const right = overlayLayout({ text: "t", startUs: 0, endUs: 1e6, x: 0.5, align: "right" }, 640, 360, 0);
  check(right !== null && right.align === "right", "alignment passes through for the draw call");
  check(
    overlayLayout({ text: "t", startUs: 1e6, endUs: 2e6 }, 640, 360, 5e5) === null,
    "layout is null when the overlay is not active"
  );
  const rot = overlayLayout({ text: "t", startUs: 0, endUs: 1e6, rotation: -15 }, 640, 360, 0);
  check(rot !== null && rot.rotation === -15, "rotation passes through");
  check(truncateLabel("short", 10) === "short", "short label untouched");
  check(truncateLabel("exactly-10", 10) === "exactly-10", "exact fit untouched");
  const cut = truncateLabel("a-very-long-source-label", 10);
  check(cut.length === 10 && cut.endsWith("\u2026"), `over-long label truncates with an ellipsis (${cut})`);
  const lateOv = {
    lanes: { video: 1, audio: 0 },
    segments: [],
    overlays: [{ text: "late", startUs: 2e6, endUs: 25e5 }]
  };
  const plan = renderPlan(lateOv, 30);
  check(plan.length === 75, `plan extends to cover the overlay end (got ${plan.length})`);
  check((plan[0].overlays ?? []).length === 0, "no overlay on early frames");
  check(
    (plan[70].overlays ?? []).length === 1 && plan[70].overlays[0].text === "late",
    "overlay active on frames inside its range"
  );
  check((plan[74].overlays ?? []).length === 1, "overlay active up to (not incl.) endUs");
  console.log(failures === 0 ? "OVERLAY TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
