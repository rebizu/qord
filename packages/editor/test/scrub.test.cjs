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

// src/scrub.ts
function scrubSourceUs(seg2, frac) {
  const clamped = Math.max(0, Math.min(1, frac));
  return seg2.fromUs + Math.round(clamped * (seg2.toUs - seg2.fromUs));
}
function createScrubGate(options) {
  const decode = options.decode;
  const now = options.now ?? (() => performance.now());
  const intervalMs = options.intervalMs;
  let inFlight = false;
  let parked = null;
  let hasParked = false;
  let lastStart = -Infinity;
  const start = (req) => {
    inFlight = true;
    lastStart = now();
    void decode(req).catch(() => {
    }).finally(() => {
      inFlight = false;
      if (hasParked) {
        const next = parked;
        parked = null;
        hasParked = false;
        start(next);
      }
    });
  };
  return {
    request(req) {
      if (inFlight) {
        parked = req;
        hasParked = true;
        return;
      }
      if (now() - lastStart >= intervalMs) start(req);
      else {
        parked = req;
        hasParked = true;
      }
    },
    cancel() {
      parked = null;
      hasParked = false;
    }
  };
}

// test/scrub.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var seg = {
  lane: { kind: "video", index: 0 },
  source: { kind: "recording", id: 1 },
  fromUs: 1e6,
  toUs: 3e6,
  startUs: 5e5
};
function makeHarness(intervalMs = 100) {
  const started = [];
  let release = null;
  let clock = 0;
  const gate = createScrubGate({
    intervalMs,
    now: () => clock,
    decode: (req) => {
      started.push(req);
      return new Promise((resolve) => {
        release = resolve;
      });
    }
  });
  return {
    started,
    gate,
    resolveFirst: () => release?.(),
    now: () => clock,
    advance: (ms) => {
      clock += ms;
    }
  };
}
async function main() {
  console.log("@qord/editor scrub gate tests");
  check(scrubSourceUs(seg, 0) === 1e6, "frac 0 \u2192 fromUs");
  check(scrubSourceUs(seg, 1) === 3e6, "frac 1 \u2192 toUs");
  check(scrubSourceUs(seg, 0.5) === 2e6, "frac 0.5 \u2192 mid-span");
  check(scrubSourceUs(seg, -0.25) === 1e6, "negative frac clamps to fromUs");
  check(scrubSourceUs(seg, 1.5) === 3e6, "frac > 1 clamps to toUs");
  check(scrubSourceUs(seg, 0.25) === 15e5, "quarter frac \u2192 exactly 1,500,000 \xB5s");
  {
    const h = makeHarness();
    h.gate.request(10);
    check(h.started.length === 1 && h.started[0] === 10, "first request decodes immediately");
  }
  {
    const h = makeHarness();
    h.gate.request(10);
    h.gate.request(20);
    h.gate.request(30);
    check(h.started.length === 1, "in-flight requests never start a second decode");
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(
      h.started.length === 2 && h.started[1] === 30,
      "settle starts exactly the latest parked request"
    );
  }
  {
    const h = makeHarness(100);
    h.gate.request(10);
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    h.advance(40);
    h.gate.request(20);
    check(h.started.length === 1, "idle re-request inside the interval does not start");
    h.advance(70);
    h.gate.request(30);
    check(
      h.started.length === 2 && h.started[1] === 30,
      "a request past the interval starts immediately"
    );
  }
  {
    const h = makeHarness();
    h.gate.request(1);
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(h.started.length === 1, "quiet settle starts nothing new");
  }
  {
    const h = makeHarness();
    h.gate.request(10);
    h.gate.request(99);
    h.gate.cancel();
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(h.started.length === 1, "cancel drops the parked request");
  }
  {
    let calls = 0;
    const gate = createScrubGate({
      intervalMs: 0,
      now: () => 0,
      decode: async (req) => {
        calls++;
        if (req === 1) throw new Error("decode blew up");
      }
    });
    gate.request(1);
    await new Promise((r) => setTimeout(r, 0));
    gate.request(2);
    await new Promise((r) => setTimeout(r, 0));
    check(calls === 2, "a rejected decode settles and the next request still starts");
  }
  console.log(failures === 0 ? "SCRUB GATE TESTS GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
