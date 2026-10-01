// @qord/editor scrub-gate tests (editor-qol_20261001 phase 2): the
// hover-scrub decode gate — latest-request-wins, at most one decode in
// flight, throttled starts — and the pointer→source-time math. The gate is
// driven by the pointermove stream (no timers): parked requests start on
// settle or on a later request past the throttle interval.
import { createScrubGate, scrubSourceUs, type EditSegment } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const seg: EditSegment = {
  lane: { kind: 'video', index: 0 },
  source: { kind: 'recording', id: 1 },
  fromUs: 1_000_000,
  toUs: 3_000_000,
  startUs: 500_000,
};

interface Harness {
  started: number[];
  resolveFirst(): void;
  gate: ReturnType<typeof createScrubGate<number>>;
  now(): number;
  advance(ms: number): void;
}

function makeHarness(intervalMs = 100): Harness {
  const started: number[] = [];
  let release: (() => void) | null = null;
  let clock = 0;
  const gate = createScrubGate<number>({
    intervalMs,
    now: () => clock,
    decode: (req) => {
      started.push(req);
      return new Promise<void>((resolve) => { release = resolve; });
    },
  });
  return {
    started,
    gate,
    resolveFirst: () => release?.(),
    now: () => clock,
    advance: (ms) => { clock += ms; },
  };
}

async function main(): Promise<number> {
  console.log('@qord/editor scrub gate tests');

  // --- pointer → source time: clamped linear map into [fromUs, toUs].
  check(scrubSourceUs(seg, 0) === 1_000_000, 'frac 0 → fromUs');
  check(scrubSourceUs(seg, 1) === 3_000_000, 'frac 1 → toUs');
  check(scrubSourceUs(seg, 0.5) === 2_000_000, 'frac 0.5 → mid-span');
  check(scrubSourceUs(seg, -0.25) === 1_000_000, 'negative frac clamps to fromUs');
  check(scrubSourceUs(seg, 1.5) === 3_000_000, 'frac > 1 clamps to toUs');
  // µs units: a 2 s span maps exactly.
  check(scrubSourceUs(seg, 0.25) === 1_500_000, 'quarter frac → exactly 1,500,000 µs');

  // --- gate: first request starts immediately.
  {
    const h = makeHarness();
    h.gate.request(10);
    check(h.started.length === 1 && h.started[0] === 10, 'first request decodes immediately');
  }

  // --- in-flight burst: only the LATEST survives; it starts on settle.
  {
    const h = makeHarness();
    h.gate.request(10);
    h.gate.request(20);
    h.gate.request(30);
    check(h.started.length === 1, 'in-flight requests never start a second decode');
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(h.started.length === 2 && h.started[1] === 30,
      'settle starts exactly the latest parked request');
  }

  // --- throttle: an idle re-request inside the interval parks; a request
  //     past the interval starts immediately.
  {
    const h = makeHarness(100);
    h.gate.request(10);
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    h.advance(40); // inside the 100 ms interval
    h.gate.request(20);
    check(h.started.length === 1, 'idle re-request inside the interval does not start');
    h.advance(70); // 110 ms since the last start
    h.gate.request(30);
    check(h.started.length === 2 && h.started[1] === 30,
      'a request past the interval starts immediately');
  }

  // --- settle with nothing parked: no extra decode.
  {
    const h = makeHarness();
    h.gate.request(1);
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(h.started.length === 1, 'quiet settle starts nothing new');
  }

  // --- cancel: leave/drag hides drop the parked request.
  {
    const h = makeHarness();
    h.gate.request(10);
    h.gate.request(99);
    h.gate.cancel();
    h.resolveFirst();
    await new Promise((r) => setTimeout(r, 0));
    check(h.started.length === 1, 'cancel drops the parked request');
  }

  // --- a failing decode must not wedge the gate.
  {
    let calls = 0;
    const gate = createScrubGate<number>({
      intervalMs: 0,
      now: () => 0,
      decode: async (req) => {
        calls++;
        if (req === 1) throw new Error('decode blew up');
      },
    });
    gate.request(1);
    await new Promise((r) => setTimeout(r, 0));
    gate.request(2);
    await new Promise((r) => setTimeout(r, 0));
    check(calls === 2, 'a rejected decode settles and the next request still starts');
  }

  console.log(failures === 0 ? 'SCRUB GATE TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
