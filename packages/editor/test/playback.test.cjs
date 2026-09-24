"use strict";

// src/index.ts
function timelineDurationUs(edl2) {
  return edl2.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
}
function segmentsActiveAt(edl2, us) {
  return edl2.segments.filter(
    (seg) => us >= seg.startUs && us < seg.startUs + (seg.toUs - seg.fromUs)
  );
}

// src/playback.ts
function paintRects(edl2, width, height) {
  const videoLanes = Math.max(1, edl2.lanes.video);
  const rects = [];
  for (let i = 0; i < videoLanes; i++) {
    if (i === 0) {
      rects.push({ x: 0, y: 0, width, height });
    } else {
      const insetWidth = Math.round(width / 4);
      const insetHeight = Math.round(height / 4);
      const slot = i - 1;
      rects.push({
        x: width - insetWidth - 8,
        y: 8 + slot * (insetHeight + 8),
        width: insetWidth,
        height: insetHeight
      });
    }
  }
  return rects;
}
var EditPlaybackDirector = class {
  constructor(edl2, factory) {
    this.edl = edl2;
    this.factory = factory;
  }
  active = /* @__PURE__ */ new Map();
  /** Players to paint/schedule at `us`, after activating/deactivating. */
  tick(us) {
    const wanted = segmentsActiveAt(this.edl, us);
    const wantedKeys = new Set(wanted.map((seg) => keyOf(seg)));
    for (const [key, player] of this.active) {
      if (!wantedKeys.has(key)) {
        player.dispose();
        this.active.delete(key);
      }
    }
    for (const seg of wanted) {
      const key = keyOf(seg);
      if (this.active.has(key)) continue;
      const player = this.factory(seg);
      if (player === null) continue;
      player.seek(us - seg.startUs + seg.fromUs);
      this.active.set(key, player);
    }
    return [...this.active.values()];
  }
  /** Disposes everything (pause/teardown). */
  dispose() {
    for (const player of this.active.values()) player.dispose();
    this.active.clear();
  }
  get activeCount() {
    return this.active.size;
  }
};
function keyOf(seg) {
  const source = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.shareId}`;
  return `${seg.lane.kind}:${seg.lane.index}:${source}:${seg.startUs}:${seg.fromUs}-${seg.toUs}`;
}
var EditPlaybackClock = class {
  positionUs = 0;
  lastNowMs = null;
  _playing = false;
  durationUs;
  constructor(edl2) {
    this.durationUs = timelineDurationUs(edl2);
  }
  get playing() {
    return this._playing;
  }
  get position() {
    return this.positionUs;
  }
  get duration() {
    return this.durationUs;
  }
  play() {
    if (this.durationUs === 0) return;
    this._playing = true;
    this.lastNowMs = null;
  }
  pause() {
    this._playing = false;
  }
  seek(us) {
    this.positionUs = Math.max(0, Math.min(us, this.durationUs));
    this.lastNowMs = null;
  }
  /** Advances by elapsed wall time; returns the new position. Reaching the
   * end pauses (replay-at-end is the user's re-press, clips precedent). */
  tick(nowMs) {
    if (this._playing) {
      if (this.lastNowMs !== null) {
        this.positionUs += Math.round((nowMs - this.lastNowMs) * 1e3);
      }
      this.lastNowMs = nowMs;
      if (this.positionUs >= this.durationUs) {
        this.positionUs = this.durationUs;
        this._playing = false;
      }
    }
    return this.positionUs;
  }
};

// test/playback.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var edl = {
  lanes: { video: 2, audio: 1 },
  segments: [
    { lane: { kind: "video", index: 0 }, source: { kind: "recording", id: 3 }, fromUs: 0, toUs: 2e6, startUs: 0 },
    { lane: { kind: "video", index: 1 }, source: { kind: "recording", id: 4 }, fromUs: 0, toUs: 1e6, startUs: 5e5 },
    { lane: { kind: "audio", index: 0 }, source: { kind: "clip", shareId: "abcd2345" }, fromUs: 0, toUs: 3e6, startUs: 0 }
  ]
};
function makeDirector(created) {
  return new EditPlaybackDirector(edl, (segment) => {
    const player = {
      segment,
      disposed: false,
      seeks: [],
      seek() {
        this.seeks.push(1);
      },
      paint() {
      },
      dispose() {
        this.disposed = true;
      }
    };
    created.push(player);
    return player;
  });
}
function main() {
  console.log("@qord/editor playback tests");
  const clock = new EditPlaybackClock(edl);
  check(clock.duration === 3e6, "clock duration = timeline duration");
  clock.play();
  check(clock.tick(1e3) === 0, "first tick anchors the wall clock (no jump)");
  check(clock.tick(1033) === 33e3, "tick advances by elapsed wall time");
  clock.pause();
  check(clock.tick(2e3) === 33e3, "paused tick holds position");
  clock.seek(28e5);
  clock.play();
  clock.tick(3e3);
  check(clock.tick(3200) === 3e6, "playhead stops at the timeline end");
  check(clock.playing === false, "end of timeline pauses");
  clock.seek(-5);
  check(clock.position === 0, "seek clamps below zero");
  const created = [];
  const director = makeDirector(created);
  let players = director.tick(0);
  check(players.length === 2, "t=0 activates video lane 0 + audio");
  players = director.tick(14e5);
  check(director.activeCount === 3, "t=1.4s all three segments alive (PiP lane joined)");
  players = director.tick(25e5);
  check(director.activeCount === 1, "t=2.5s only the audio tail survives");
  check(created.filter((p) => p.disposed).length === 2, "the two ended video players were disposed");
  director.dispose();
  check(director.activeCount === 0 && created.every((p) => p.disposed), "dispose tears everything down");
  const seeked = [];
  const d2 = new EditPlaybackDirector(edl, (segment) => {
    const player = {
      segment,
      disposed: false,
      seeks: [],
      seek(us) {
        player.at = us;
      },
      paint() {
      },
      dispose() {
      }
    };
    seeked.push(player);
    return player;
  });
  d2.tick(14e5);
  const pip = seeked.find((p) => p.segment.lane.kind === "video" && p.segment.lane.index === 1);
  check(
    pip !== void 0 && pip.at === 9e5,
    "activated player is seeked to the mapped source position"
  );
  const rects = paintRects(edl, 640, 480);
  check(rects.length === 2, "one rect per video lane");
  check(rects[0].x === 0 && rects[0].width === 640, "lane 0 is full-frame");
  check(rects[1].width === 160 && rects[1].x + rects[1].width === 640 - 8, "lane 1 is a right-anchored inset");
  const single = paintRects({ lanes: { video: 1, audio: 1 }, segments: [] }, 640, 480);
  check(single.length === 1 && single[0].height === 480, "single video lane fills the canvas");
  console.log(failures === 0 ? "PLAYBACK TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
