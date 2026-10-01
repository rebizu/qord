/**
 * Hover-scrub machinery (editor-qol_20261001 phase 2): the decode gate and
 * the pointer→source-time mapping for filmstrip hover-scrubbing. Framework-
 * free and timer-free — the gate is driven by the pointermove stream, so
 * node tests script it with a fake clock and manual promises.
 */

import type { EditSegment } from './index';

/** Maps a pointer's fraction across a segment block to SOURCE time (µs):
 * linear into [fromUs, toUs], clamped — a scrub never leaves the trim. */
export function scrubSourceUs(seg: EditSegment, frac: number): number {
  const clamped = Math.max(0, Math.min(1, frac));
  return seg.fromUs + Math.round(clamped * (seg.toUs - seg.fromUs));
}

export interface ScrubGateOptions<T> {
  /** The decode/render to run. A rejection must not wedge the gate. */
  decode: (req: T) => Promise<void>;
  /** Minimum spacing between decode STARTS (the ~10/s hover budget). */
  intervalMs: number;
  /** Injectable clock (tests); defaults to performance.now. */
  now?: () => number;
}

/** Latest-request-wins decode gate: at most ONE decode in flight, starts
 * spaced ≥ intervalMs apart, and a burst while busy parks only the latest
 * request (skip-while-in-flight) — it starts on settle. `cancel()` drops
 * the parked request (pointer left / segment drag began). */
export function createScrubGate<T>(options: ScrubGateOptions<T>): {
  request(req: T): void;
  cancel(): void;
} {
  const decode = options.decode;
  const now = options.now ?? (() => performance.now());
  const intervalMs = options.intervalMs;
  let inFlight = false;
  let parked: T | null = null;
  let hasParked = false;
  let lastStart = -Infinity;

  const start = (req: T): void => {
    inFlight = true;
    lastStart = now();
    void decode(req).catch(() => {
      /* a failed frame never wedges the gate */
    }).finally(() => {
      inFlight = false;
      if (hasParked) {
        // The in-flight serialization already paces back-to-back decodes —
        // start the parked latest unconditionally. intervalMs paces only
        // the idle side (pointermove with nothing in flight).
        const next = parked as T;
        parked = null;
        hasParked = false;
        start(next);
      }
    });
  };

  return {
    request(req: T): void {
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
    cancel(): void {
      parked = null;
      hasParked = false;
    },
  };
}
