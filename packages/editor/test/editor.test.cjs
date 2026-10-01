"use strict";

// src/snap.ts
function snapTo(rawUs, targets, thresholdUs) {
  let best = rawUs;
  let bestDist = thresholdUs;
  for (const target of targets) {
    const dist = Math.abs(target - rawUs);
    if (dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }
  return best;
}
function snapTargets(segments, dragged, durationUs, playheadUs, secondStepUs = 1e6) {
  const targets = [playheadUs, 0];
  for (let t = stepCeil(secondStepUs); t <= durationUs + secondStepUs; t += secondStepUs) targets.push(t);
  for (const seg of segments) {
    if (seg === dragged) continue;
    targets.push(seg.startUs, seg.startUs + (seg.toUs - seg.fromUs));
  }
  return targets;
}
function stepCeil(step) {
  return step;
}
function snapThresholdUs(pixels, pxPerUs) {
  return pxPerUs > 0 ? Math.round(pixels / pxPerUs) : 0;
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
function crossfadeAlpha(seg, us) {
  if (!seg.transition || seg.transition.us <= 0) return 1;
  return clamp01((us - seg.startUs) / seg.transition.us);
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
function timelineDurationUs(edl) {
  return edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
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
function segmentAt(edl, lane, us) {
  return segmentsActiveAt(edl, us).find(
    (seg) => seg.lane.kind === lane.kind && seg.lane.index === lane.index
  ) ?? null;
}
function clampSegmentToSource(seg, sourceDurationUs) {
  return { ...seg, toUs: Math.min(seg.toUs, sourceDurationUs) };
}

// test/editor.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var valid = {
  lanes: { video: 2, audio: 1 },
  segments: [
    { lane: { kind: "video", index: 0 }, source: { kind: "recording", id: 3 }, fromUs: 0, toUs: 5e6, startUs: 0 },
    { lane: { kind: "video", index: 1 }, source: { kind: "recording", id: 4 }, fromUs: 1e6, toUs: 3e6, startUs: 1e6 },
    { lane: { kind: "audio", index: 0 }, source: { kind: "clip", shareId: "abcd2345" }, fromUs: 0, toUs: 8e6, startUs: 0 }
  ]
};
function main() {
  console.log("@qord/editor unit tests");
  check(validateEdl(valid, {}).length === 0, "valid EDL passes");
  const durations = { "recording:3": 6e6, "recording:4": 4e6, "clip:abcd2345": 8e6 };
  check(validateEdl(valid, durations).length === 0, "valid EDL passes with source durations");
  check(validateEdl(null, {}).length > 0, "null EDL rejected");
  check(validateEdl({}, {}).length > 0, "EDL without lanes rejected");
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0], lane: { kind: "video", index: 5 } }] }, {}).length > 0,
    "lane index beyond lane count rejected"
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ lane: { kind: "audio", index: 0 }, source: { kind: "recording", id: 1 }, fromUs: 0, toUs: 1, startUs: 0 }] }, {}).length > 0,
    "audio segment without an audio lane rejected"
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0], fromUs: 5e6, toUs: 5e6 }] }, {}).length > 0,
    "empty trim (fromUs == toUs) rejected"
  );
  check(
    validateEdl({ lanes: { video: 1, audio: 1 }, segments: [{ ...valid.segments[0], fromUs: 3e6, toUs: 1e6 }] }, {}).length > 0,
    "reversed trim rejected"
  );
  check(
    validateEdl(valid, { "recording:3": 4e6 }).some((e) => e.includes("beyond")),
    "trim beyond known source duration rejected"
  );
  check(
    validateEdl({ lanes: { video: 2, audio: 1 }, segments: [valid.segments[0], { ...valid.segments[0] }] }, {}).some((e) => e.includes("overlap")),
    "same-lane overlap rejected"
  );
  check(timelineDurationUs(valid) === 8e6, "timeline duration = furthest segment end");
  check(timelineDurationUs({ lanes: { video: 1, audio: 1 }, segments: [] }) === 0, "empty timeline duration 0");
  check(segmentsActiveAt(valid, 2e6).length === 3, "all three segments active mid-timeline");
  check(segmentsActiveAt(valid, 6e6).length === 1, "only the long audio tail active past the video");
  check(segmentAt(valid, { kind: "video", index: 0 }, 2e6)?.source.kind === "recording", "segmentAt resolves the video lane");
  check(segmentAt(valid, { kind: "video", index: 1 }, 0) === null, "PiP lane not yet started at 0");
  const clamped = clampSegmentToSource(valid.segments[0], 4e6);
  check(clamped.toUs === 4e6 && clamped.fromUs === 0, "clamp pulls toUs back to the source length");
  check(clampSegmentToSource(valid.segments[0], 1e7).toUs === 5e6, "in-range trim untouched");
  const targets = [0, 1e6, 2e6, 5e6];
  check(snapTo(102e4, targets, 5e4) === 1e6, "within threshold snaps to the second mark");
  check(snapTo(13e5, targets, 5e4) === 13e5, "outside threshold keeps the raw value");
  check(snapTo(196e4, [1e6, 2e6], 5e4) === 2e6, "nearest target wins");
  const segs = [
    { startUs: 0, toUs: 2e6, fromUs: 0 },
    { startUs: 3e6, toUs: 4e6, fromUs: 5e5 }
  ];
  const dragged = { startUs: 5e5, toUs: 15e5, fromUs: 25e4 };
  const tset = snapTargets(segs, dragged, 5e6, 25e5);
  check(tset.includes(25e5) && tset.includes(0), "targets include playhead and zero");
  check(tset.includes(3e6) && tset.includes(5e6), "targets include neighbour edges");
  check(
    tset.includes(1e6) && !tset.includes(5e5) && !tset.includes(15e5),
    "second marks included, dragged edges excluded"
  );
  check(snapThresholdUs(8, 990 / 5e6) === 40404, "threshold converts pixels at the zoom scale");
  const xfBase = {
    lanes: { video: 1, audio: 0 },
    segments: [
      { lane: { kind: "video", index: 0 }, source: { kind: "recording", id: 1 }, fromUs: 0, toUs: 3e6, startUs: 0 },
      {
        lane: { kind: "video", index: 0 },
        source: { kind: "recording", id: 2 },
        fromUs: 0,
        toUs: 3e6,
        startUs: 25e5,
        transition: { kind: "crossfade", us: 5e5 }
      }
    ]
  };
  check(validateEdl(xfBase, {}).length === 0, "declared crossfade overlap accepted");
  const undeclared = {
    lanes: { video: 1, audio: 0 },
    segments: [xfBase.segments[0], { ...xfBase.segments[1], transition: void 0 }]
  };
  check(validateEdl(undeclared, {}).some((e) => e.includes("overlap")), "undeclared overlap still rejected");
  const overDeclared = {
    lanes: { video: 1, audio: 0 },
    segments: [xfBase.segments[0], { ...xfBase.segments[1], transition: { kind: "crossfade", us: 4e5 } }]
  };
  check(validateEdl(overDeclared, {}).some((e) => e.includes("overlap")), "overlap beyond the declared crossfade rejected");
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [
    xfBase.segments[0],
    { ...xfBase.segments[1], startUs: 2e6, transition: { kind: "crossfade", us: 35e5 } }
  ] }, {}).some((e) => e.includes("crossfade")), "crossfade longer than the incoming segment rejected");
  const both = segmentsActiveAt(xfBase, 275e4);
  check(both.length === 2, "both segments active mid-crossfade");
  check(segmentsActiveAt(xfBase, 32e5).length === 1, "outgoing segment gone after the window");
  check(crossfadeAlpha(xfBase.segments[1], 25e5) === 0, "crossfade alpha 0 at window start");
  check(Math.abs(crossfadeAlpha(xfBase.segments[1], 275e4) - 0.5) < 0.01, "crossfade alpha 0.5 mid-window");
  check(crossfadeAlpha(xfBase.segments[1], 3e6) === 1, "crossfade alpha 1 at window end");
  check(crossfadeAlpha(xfBase.segments[0], 1e6) === 1, "segment without transition is opaque");
  const faded = {
    lane: { kind: "video", index: 0 },
    source: { kind: "recording", id: 1 },
    fromUs: 0,
    toUs: 3e6,
    startUs: 0,
    fadeInUs: 5e5,
    fadeOutUs: 1e6
  };
  check(fadeAlpha(faded, 0) === 0, "fade-in starts at black");
  check(fadeAlpha(faded, 25e4) === 0.5, "fade-in ramps to half");
  check(fadeAlpha(faded, 1e6) === 1, "fully opaque between fades");
  check(Math.abs(fadeAlpha(faded, 275e4) - 0.25) < 0.01, "fade-out ramps down");
  check(fadeAlpha(faded, 3e6) === 0, "fade-out ends at black");
  const noFades = { ...faded, fadeInUs: void 0, fadeOutUs: void 0 };
  check(fadeAlpha(noFades, 0) === 1, "no fades means fully opaque");
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ ...faded, fadeInUs: 4e6 }] }, {}).some((e) => e.includes("fade")), "fade longer than the segment rejected");
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [{ ...faded, fadeInUs: 2e6, fadeOutUs: 2e6 }] }, {}).some((e) => e.includes("fade")), "fadeIn + fadeOut beyond the segment rejected");
  check(validateEdl({ lanes: { video: 1, audio: 0 }, segments: [faded] }, {}).length === 0, "valid fades accepted");
  console.log(failures === 0 ? "EDITOR TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
