"use strict";

// src/capture.ts
var CAPTURE_BUDGET_MS = {
  "240p15": 1e3 / 15,
  "240p30": 1e3 / 30,
  "480p15": 1e3 / 15
};

// src/index.ts
var RungOverride = class {
  modes = /* @__PURE__ */ new Map();
  set(key, mode) {
    this.modes.set(key, mode);
  }
  mode(key) {
    return this.modes.get(key) ?? "auto";
  }
  /** True when the loss-driven adapter may move this tile. */
  canAdapt(key) {
    return this.mode(key) === "auto";
  }
  /** Tile badge text: 'pinned …' for manual overrides, 'low bw …' when
   * auto-adaptation is on the low rung, '' when nothing needs saying.
   * Kind-aware: camera rungs are native/160×120; screen rungs are
   * capture-capped/high-scale and half-scale — camera numbers on a screen
   * tile would be dishonest copy. */
  badge(key, activeRung, kind = "camera") {
    const mode = this.mode(key);
    if (kind === "screen") {
      if (mode !== "auto") return mode === 1 ? "pinned high" : "pinned low";
      return activeRung === 2 ? "low bw \u2014 low rung" : "";
    }
    if (mode !== "auto") {
      return mode === 1 ? "pinned native" : mode === 3 ? "pinned 640\xD7480" : "pinned 160\xD7120";
    }
    return activeRung === 2 ? "low bw \u2014 160\xD7120" : activeRung === 3 ? "" : "";
  }
};
var SurvivalMode = class {
  constructor(overrides) {
    this.overrides = overrides;
  }
  on = false;
  setActive(active) {
    this.on = active;
  }
  get active() {
    return this.on;
  }
  /** The subscription mode a tile should use right now: the floor wins
   * over any pin while survival is on. */
  effectiveMode(key) {
    return this.on ? 2 : this.overrides.mode(key);
  }
  /** The loss adapter may never bump a tile survival is holding down. */
  canAdapt(key) {
    return !this.on && this.overrides.canAdapt(key);
  }
  /** Badge for a tile: survival copy while forcing, otherwise the tile's
   * own cause (pin / low-bw / none). Kind-aware like RungOverride. */
  badge(key, activeRung, kind) {
    if (!this.on) return this.overrides.badge(key, activeRung, kind);
    return kind === "screen" ? "survival low" : "survival 160\xD7120";
  }
  /** Which sids a dual-rung publisher should have published right now:
   * [native, low] normally, low only under survival (uplink halves). */
  publishSids(sids) {
    return this.on ? [sids[1]] : [sids[0], sids[1]];
  }
  /** The live topology change when the flag flips mid-publish: enabling
   * unpublishes the native rung sid, disabling re-publishes it, and no
   * change needs nothing. */
  switchTransition(sids, previousOn, nowOn) {
    if (previousOn === nowOn) return null;
    return nowOn ? { unpublish: sids[0] } : { publish: sids[0] };
  }
};

// test/survival.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
async function main() {
  console.log("@qord/voice SurvivalMode tests");
  {
    const pins = new RungOverride();
    pins.set("alice", 1);
    const survival = new SurvivalMode(pins);
    check(survival.effectiveMode("alice") === 1, "survival off keeps the tile pin");
    survival.setActive(true);
    check(survival.effectiveMode("alice") === 2, "survival forces 160\xD7120 over a native pin");
    check(survival.effectiveMode("bob") === 2, "survival forces 160\xD7120 over auto");
    check(!survival.canAdapt("alice"), "loss adapter may not bump the tile while survival is on");
    survival.setActive(false);
    check(survival.effectiveMode("alice") === 1, "turning survival off restores the pin");
    check(survival.canAdapt("bob"), "auto tiles adapt again when survival is off");
  }
  {
    const pins = new RungOverride();
    pins.set("alice", 1);
    const survival = new SurvivalMode(pins);
    survival.setActive(true);
    check(survival.badge("alice", 2, "camera") === "survival 160\xD7120", "camera badge under survival");
    check(survival.badge("screen1", 2, "screen") === "survival low", "screen badge under survival (kind-aware)");
    survival.setActive(false);
    check(survival.badge("alice", 1, "camera") === "pinned native", "badge delegates to the pin when off");
    check(survival.badge("bob", 2, "camera") === "low bw \u2014 160\xD7120", "badge delegates to adaptation when off");
  }
  {
    const survival = new SurvivalMode(new RungOverride());
    const sids = [3, 4];
    check(JSON.stringify(survival.publishSids(sids)) === "[3,4]", "off: publish both rungs");
    survival.setActive(true);
    check(JSON.stringify(survival.publishSids(sids)) === "[4]", "on: publish only the low rung");
    check(
      JSON.stringify(survival.switchTransition(sids, false, true)) === JSON.stringify({ unpublish: 3 }),
      "enabling mid-publish unpublishes the native rung"
    );
    check(
      JSON.stringify(survival.switchTransition(sids, true, false)) === JSON.stringify({ publish: 3 }),
      "disabling mid-publish re-publishes the native rung"
    );
    check(survival.switchTransition(sids, true, true) === null, "no transition when the flag did not change");
  }
  console.log(failures === 0 ? "SURVIVAL TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
main().then((code) => process.exit(code));
