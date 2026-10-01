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

// src/index.ts
function segmentAudioParams(seg, us) {
  return { gain: (seg.gain ?? 1) * fadeAlpha(seg, us), pan: seg.pan ?? 0 };
}
function fadeAlpha(seg, us) {
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  let alpha = 1;
  if (seg.fadeInUs !== void 0 && seg.fadeInUs > 0) {
    alpha *= clamp01(rel / seg.fadeInUs);
  }
  if (seg.fadeOutUs !== void 0 && seg.fadeOutUs > 0) {
    alpha *= clamp01((span - rel) / seg.fadeOutUs);
  }
  return alpha;
}
function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}
function sourceKey(source) {
  return source.kind === "recording" ? `recording:${source.id}` : `clip:${source.shareId}`;
}
function isFiniteNonNegative2(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function validateEdl(value, sourceDurationsUs) {
  const problems = [];
  const edl2 = value;
  if (edl2 === null || typeof edl2 !== "object") return ["EDL is not an object"];
  if (!edl2.lanes || typeof edl2.lanes !== "object") return ["EDL has no lanes"];
  if (!Number.isInteger(edl2.lanes.video) || edl2.lanes.video < 0) problems.push("video lane count invalid");
  if (!Number.isInteger(edl2.lanes.audio) || edl2.lanes.audio < 0) problems.push("audio lane count invalid");
  if (!Array.isArray(edl2.segments)) {
    problems.push("segments is not an array");
    return problems;
  }
  const occupied = /* @__PURE__ */ new Map();
  for (const seg of edl2.segments) {
    if (!seg || typeof seg !== "object") {
      problems.push("segment is not an object");
      continue;
    }
    const laneKind = seg.lane?.kind;
    if (laneKind !== "video" && laneKind !== "audio") {
      problems.push("segment lane kind invalid");
      continue;
    }
    if (!Number.isInteger(seg.lane.index) || seg.lane.index < 0 || seg.lane.index >= edl2.lanes[laneKind]) {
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
  if (edl2.overlays !== void 0) {
    problems.push(...validateOverlays(edl2.overlays));
  }
  return problems;
}

// test/audio-params.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var durations = { "recording:1": 1e7 };
function edl(segments) {
  return {
    lanes: { video: 1, audio: 1 },
    segments
  };
}
var baseSegment = {
  lane: { kind: "audio", index: 0 },
  source: { kind: "recording", id: 1 },
  fromUs: 0,
  toUs: 5e6,
  startUs: 0
};
async function main() {
  console.log("@qord/editor EDL v4 gain/pan tests");
  {
    const v3 = {
      lanes: { video: 1, audio: 1 },
      segments: [{
        ...baseSegment,
        fadeInUs: 5e5,
        fadeOutUs: 25e4,
        transition: { kind: "crossfade", us: 1e5 }
      }],
      overlays: []
    };
    check(validateEdl(v3, durations).length === 0, "v3-shaped EDL (fades + crossfade + overlays) validates clean");
    const params = segmentAudioParams(v3.segments[0], 2e6);
    check(params.gain === 1 && params.pan === 0, "no gain/pan fields derive unity defaults");
  }
  {
    const problems = validateEdl(edl([
      { ...baseSegment, gain: 0 },
      { ...baseSegment, startUs: 6e6, gain: 2, pan: -1 },
      { ...baseSegment, startUs: 12e6, gain: 1.5, pan: 1 }
    ]), durations);
    check(problems.length === 0, `gain 0/2/1.5 and pan -1/1 validate clean (${problems.join("; ")})`);
  }
  {
    const bad = validateEdl(edl([{ ...baseSegment, gain: -0.1 }]), durations);
    check(bad.some((p) => p.includes("gain")), "negative gain rejected");
    const tooLoud = validateEdl(edl([{ ...baseSegment, gain: 2.5 }]), durations);
    check(tooLoud.some((p) => p.includes("gain")), "gain above 2 rejected");
    const notANumber = validateEdl(edl([{ ...baseSegment, gain: "loud" }]), durations);
    check(notANumber.some((p) => p.includes("gain")), "non-numeric gain rejected");
    const nan = validateEdl(edl([{ ...baseSegment, gain: Number.NaN }]), durations);
    check(nan.some((p) => p.includes("gain")), "NaN gain rejected");
    const panLow = validateEdl(edl([{ ...baseSegment, pan: -1.5 }]), durations);
    check(panLow.some((p) => p.includes("pan")), "pan below -1 rejected");
    const panHigh = validateEdl(edl([{ ...baseSegment, pan: 1.2 }]), durations);
    check(panHigh.some((p) => p.includes("pan")), "pan above 1 rejected");
    const gainProblem = validateEdl(edl([{ ...baseSegment, gain: 0.5, pan: 9 }]), durations);
    check(
      gainProblem.length === 1 && gainProblem[0].includes("pan"),
      "legal gain does not mask an illegal pan"
    );
  }
  {
    const seg = { ...baseSegment, gain: 0.25, pan: -0.5 };
    const early = segmentAudioParams(seg, 0);
    const late = segmentAudioParams(seg, 4e6);
    check(early.gain === 0.25 && late.gain === 0.25, "explicit gain passes through unchanged");
    check(early.pan === -0.5 && late.pan === -0.5, "pan is position-independent");
  }
  {
    const fadeIn = { ...baseSegment, gain: 0.5, fadeInUs: 1e6 };
    check(segmentAudioParams(fadeIn, 0).gain === 0, "fade-in start composes to silence");
    check(
      Math.abs(segmentAudioParams(fadeIn, 5e5).gain - 0.25) < 1e-9,
      "mid-fade gain is base \xD7 fade fraction"
    );
    check(segmentAudioParams(fadeIn, 1e6).gain === 0.5, "fade-in end restores base gain");
    const fadeOut = { ...baseSegment, gain: 2, fadeOutUs: 1e6 };
    check(segmentAudioParams(fadeOut, 45e5).gain === 1, "fade-out tail scales the base gain");
    check(segmentAudioParams(fadeOut, 4e6).gain === 2, "before the fade-out window gain is untouched");
    const muted = { ...baseSegment, gain: 0, fadeInUs: 1e6 };
    check(segmentAudioParams(muted, 5e5).gain === 0, "a muted segment stays silent mid-fade");
  }
  {
    const boundary = edl([{ ...baseSegment, gain: 2, pan: -1 }]);
    check(validateEdl(boundary, durations).length === 0, "boundary values validate");
    const params = segmentAudioParams(boundary.segments[0], 0);
    check(params.gain === 2 && params.pan === -1, "boundary values derive verbatim params");
  }
  console.log(failures === 0 ? "EDL V4 TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
