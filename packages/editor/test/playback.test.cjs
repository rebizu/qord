"use strict";

// src/history.ts
var HistoryStack = class {
  constructor(initial, cap = 100) {
    this.cap = cap;
    if (cap < 1) throw new Error("history cap must be \u2265 1");
    this.stack = [initial];
    this.index = 0;
  }
  stack;
  index;
  get canUndo() {
    return this.index > 0;
  }
  get canRedo() {
    return this.index < this.stack.length - 1;
  }
  get current() {
    return this.stack[this.index];
  }
  /** Call after a completed mutation with the new state. Anything after the
   * current position (a redo branch) is discarded; the oldest state drops
   * when the cap is reached. */
  commit(next) {
    if (next === this.stack[this.index]) return;
    this.stack.splice(this.index + 1);
    this.stack.push(next);
    while (this.stack.length > this.cap) this.stack.shift();
    this.index = this.stack.length - 1;
  }
  /** Steps back and returns that state, or null at the oldest end. */
  undo() {
    if (!this.canUndo) return null;
    this.index--;
    return this.stack[this.index];
  }
  /** Steps forward and returns that state, or null at the newest end. */
  redo() {
    if (!this.canRedo) return null;
    this.index++;
    return this.stack[this.index];
  }
};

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

// src/index.ts
function timelineDurationUs(edl2) {
  return edl2.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
}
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
  live = /* @__PURE__ */ new Map();
  /** Players to paint/schedule at `us`, after activating/deactivating. */
  tick(us) {
    const wanted = segmentsActiveAt(this.edl, us);
    const wantedKeys = new Set(wanted.map((seg) => keyOf(seg)));
    for (const [key, player] of this.live) {
      if (!wantedKeys.has(key)) {
        player.dispose();
        this.live.delete(key);
      }
    }
    for (const seg of wanted) {
      const key = keyOf(seg);
      if (this.live.has(key)) continue;
      const player = this.factory(seg);
      if (player === null) continue;
      player.seek(us - seg.startUs + seg.fromUs);
      this.live.set(key, player);
    }
    return [...this.live.values()];
  }
  /** Disposes everything (pause/teardown). */
  dispose() {
    for (const player of this.live.values()) player.dispose();
    this.live.clear();
  }
  get activeCount() {
    return this.live.size;
  }
  /** The live players in tick order (editor-share-mix_20261001 phase 4):
   * the browser audio-chain assertions and debug hooks read them. */
  get active() {
    return [...this.live.values()];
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
  check(
    director.active.length === 1 && director.active[0] === players[0],
    "active exposes the live players in tick order"
  );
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
  const hist = new HistoryStack("v0");
  check(hist.canUndo === false && hist.canRedo === false, "fresh history cannot step");
  hist.commit("v1");
  hist.commit("v2");
  check(hist.current === "v2" && hist.canUndo, "commit advances to the newest state");
  check(hist.undo() === "v1" && hist.current === "v1", "undo steps back");
  check(hist.redo() === "v2" && hist.current === "v2", "redo steps forward");
  hist.undo();
  hist.commit("v1b");
  check(
    hist.current === "v1b" && !hist.canRedo,
    "commit after undo discards the redo branch"
  );
  check(
    hist.undo() === "v1" && hist.undo() === "v0" && hist.undo() === null,
    "undo stops at the oldest state"
  );
  const capped = new HistoryStack("s0", 3);
  capped.commit("s1");
  capped.commit("s2");
  capped.commit("s3");
  capped.commit("s4");
  check(
    capped.undo() === "s3" && capped.undo() === "s2" && capped.undo() === null,
    "history cap drops the oldest states"
  );
  check(
    new HistoryStack("a").commit("a") === void 0 && !new HistoryStack("a").canRedo,
    "committing an identical state is a no-op (no redo branch noise)"
  );
  console.log(failures === 0 ? "PLAYBACK TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
