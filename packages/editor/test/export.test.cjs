"use strict";

// src/export.ts
function renderPlan(edl2, fps) {
  const durationUs = maxEndUs(edl2);
  const frameCount = Math.max(0, Math.ceil(durationUs / 1e6 * fps));
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const us = Math.round(i * 1e6 / fps);
    const layers = segmentsActiveAt(edl2, us).filter((seg) => seg.lane.kind === "video").slice().sort((a, b) => a.lane.index - b.lane.index).map((segment) => ({
      segment,
      sourceUs: segment.fromUs + (us - segment.startUs),
      alpha: layerAlpha(segment, us)
    }));
    frames.push({ us, layers, overlays: overlaysActiveAt(edl2, us) });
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
function maxEndUs(edl2) {
  const segmentEnd = edl2.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
  return (edl2.overlays ?? []).reduce((max, ov) => Math.max(max, ov.endUs), segmentEnd);
}
function audioMixdown(edl2, rate) {
  return edl2.segments.filter((seg) => seg.lane.kind === "audio").map((seg) => ({
    segment: seg,
    startSample: Math.round(seg.startUs / 1e6 * rate),
    endSample: Math.round((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6 * rate),
    sourceFromSample: Math.round(seg.fromUs / 1e6 * rate),
    sourceToSample: Math.round(seg.toUs / 1e6 * rate)
  }));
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
function overlaysActiveAt(edl2, us) {
  return (edl2.overlays ?? []).filter((ov) => us >= ov.startUs && us < ov.endUs);
}

// src/index.ts
function segmentsActiveAt(edl2, us) {
  return edl2.segments.filter((seg) => {
    let endUs = seg.startUs + (seg.toUs - seg.fromUs);
    for (const follower of edl2.segments) {
      if (follower === seg || follower.lane.kind !== seg.lane.kind || follower.lane.index !== seg.lane.index) continue;
      if (follower.transition?.kind !== "crossfade") continue;
      const followerOverlap = follower.startUs < endUs ? endUs - follower.startUs : 0;
      if (followerOverlap <= 0 || followerOverlap > follower.transition.us) continue;
      endUs = Math.max(endUs, follower.startUs + follower.transition.us);
    }
    return us >= seg.startUs && us < endUs;
  });
}

// test/export.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function srcId(source) {
  return source.kind === "recording" ? source.id : -1;
}
var edl = {
  lanes: { video: 2, audio: 1 },
  segments: [
    // Base video: 0 → 4.0s, fade-in 1s, fade-out 0.8s
    {
      lane: { kind: "video", index: 0 },
      source: { kind: "recording", id: 1 },
      fromUs: 0,
      toUs: 4e6,
      startUs: 0,
      fadeInUs: 1e6,
      fadeOutUs: 8e5
    },
    // PiP video: 1 → 3s, crossfading in over 0.5s
    {
      lane: { kind: "video", index: 1 },
      source: { kind: "recording", id: 2 },
      fromUs: 5e5,
      toUs: 25e5,
      startUs: 1e6,
      transition: { kind: "crossfade", us: 5e5 }
    },
    // Audio: 0 → 3.5s
    {
      lane: { kind: "audio", index: 0 },
      source: { kind: "recording", id: 3 },
      fromUs: 0,
      toUs: 35e5,
      startUs: 0
    }
  ]
};
function main() {
  console.log("@qord/editor export tests");
  const plan = renderPlan(edl, 25);
  check(plan.length === 100, "25 fps over 4.0 s = 100 frames");
  check(plan[0].us === 0 && plan[1].us === 4e4, "frame timestamps step 1/fps");
  check(plan[0].layers.length === 1, "t=0: base video + nothing else");
  const mid = plan[50];
  check(mid.layers.length === 2, "t=2.0s: both video layers active (audio rides the mixdown)");
  const baseMid = mid.layers.find((l) => srcId(l.segment.source) === 1);
  check(baseMid.alpha === 1, "base past its fades is opaque");
  check(baseMid.sourceUs === 2e6, "source position maps 1:1 for a from=0 trim");
  const pipMid = mid.layers.find((l) => srcId(l.segment.source) === 2);
  check(pipMid.sourceUs === 15e5, "PiP source maps through its trim offset");
  check(pipMid.alpha === 1, "PiP past its crossfade window is opaque");
  const at150 = plan[37];
  const pipEarly = at150.layers.find((l) => srcId(l.segment.source) === 2);
  check(
    pipEarly !== void 0 && pipEarly.alpha > 0 && pipEarly.alpha < 1,
    "PiP alpha ramps inside its crossfade window"
  );
  const baseAt200 = plan[5];
  check(baseAt200.layers[0].alpha === 0.2, "fade-in alpha ramps from black");
  const baseAt3800 = plan[95];
  check(Math.abs(baseAt3800.layers[0].alpha - 0.25) < 0.01, "fade-out ramps to black");
  const mix = audioMixdown(edl, 48e3);
  check(mix.length === 1, "one audio placement for one audio segment");
  const place = mix[0];
  check(place.startSample === 0, "audio starts at sample 0");
  check(place.endSample === Math.round(35e5 / 1e6 * 48e3), "placement ends at the segment timeline end");
  check(
    place.sourceFromSample === 0 && place.sourceToSample === 35e5 * 0.048,
    "source trim maps at the output rate"
  );
  check(QOV_END_MARKER.length === 10 && QOV_END_MARKER[0] === 255, "END marker is FF 00 \xD79");
  console.log(failures === 0 ? "EXPORT TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
