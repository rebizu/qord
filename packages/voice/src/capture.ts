// Capture-mode selection (wasm-encoder_20261008 Phase 4) — the node-testable
// core: mode catalog, getUserMedia constraint derivation, camera rung
// topology, and the encode-time adaptive selector.
//
// House rules honored here:
// - ideal-not-exact constraints (the Safari lesson: exact constraints
//     OverconstrainedError on devices that can't hit the exact numbers);
// - honesty is the brand: the adapter's badge always states the current
//     capture, and only the 'adaptive' mode ever moves on its own;
// - survival keeps its low-rung-only topology untouched.

export type ConcreteCaptureMode = '240p15' | '240p30' | '480p15';
export type CaptureMode = ConcreteCaptureMode | 'adaptive';

/** The simulcast ladder (single definition — index.ts re-exports it):
 * 1 = 320×240, 2 = 160×120 floor, 3 = 640×480 highest. */
export type Rung = 1 | 2 | 3;

export interface CaptureSpec {
  width: number;
  height: number;
  fps: number;
  /** Human label for badges/settings ('320×240@15'). */
  label: string;
}

/** The ladder, cheapest first. Rung semantics (spec): 1 = 320×240,
 * 2 = 160×120, 3 = 640×480 (highest). The capture spec is the NATIVE
 * size; the 160×120 floor rung is derived by the sender's canvases. */
export const CAPTURE_SPECS: Record<ConcreteCaptureMode, CaptureSpec> = {
  '240p15': { width: 320, height: 240, fps: 15, label: '320×240@15' },
  '240p30': { width: 320, height: 240, fps: 30, label: '320×240@30' },
  '480p15': { width: 640, height: 480, fps: 15, label: '640×480@15' },
};

/** Frame budget per mode in ms (1000/fps) — the encode-time yardstick. */
export const CAPTURE_BUDGET_MS: Record<ConcreteCaptureMode, number> = {
  '240p15': 1000 / 15,
  '240p30': 1000 / 30,
  '480p15': 1000 / 15,
};

/** Cost order for adaptation (cheapest → priciest). */
const COST_ORDER: ConcreteCaptureMode[] = ['240p15', '240p30', '480p15'];

/** The camera rung ladder for a mode (non-survival): the 240p modes are
 * today's two-rung topology ([1, 2] — combined rung 1 + floor rung 2);
 * 480p adds rung 3 (640×480, highest) and keeps 1 and 2. Survival always
 * publishes the low rung only — untouched by this track. */
export function cameraRungs(mode: CaptureMode, survival: boolean): Rung[] {
  if (survival) return [2];
  const concrete = mode === 'adaptive' ? '240p15' : mode;
  return concrete === '480p15' ? [3, 1, 2] : [1, 2];
}

/** Framework-free constraint shape (structurally compatible with the DOM's
 * MediaTrackConstraints at the browser call site — this package carries no
 * DOM types). */
export interface CaptureConstraints {
  width: { ideal: number };
  height: { ideal: number };
  frameRate: { ideal: number };
}

/** getUserMedia video constraints for a mode — ideal-not-exact (the Safari
 * lesson): devices that cannot hit the numbers still capture, downsized by
 * the browser, rather than failing the whole publish. */
export function captureConstraints(mode: CaptureMode): CaptureConstraints {
  const spec = CAPTURE_SPECS[mode === 'adaptive' ? '240p15' : mode];
  return {
    width: { ideal: spec.width },
    height: { ideal: spec.height },
    frameRate: { ideal: spec.fps },
  };
}

/**
 * Encode-time adaptive selector ('adaptive' mode only). Feeds per-frame
 * encode times; drops a step when the window says the current mode busts
 * its frame budget, climbs when a cheaper mode would clearly also carry
 * the next one. Hysteresis: separate drop/climb ratios + a minimum dwell
 * between switches, so a noisy encode never flaps the topology.
 */
export class EncodeTimeAdapter {
  private active: ConcreteCaptureMode = '240p15';
  private window: number[] = [];
  private lastSwitchMs = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly options: {
      /** Rolling window size (frames). */
      windowSize?: number;
      /** Drop when mean > ratio × current budget. */
      dropRatio?: number;
      /** Climb when mean < ratio × the candidate's budget. */
      climbRatio?: number;
      /** No switch sooner than this after the last one (ms). */
      minDwellMs?: number;
    } = {},
  ) {}

  current(): ConcreteCaptureMode {
    return this.active;
  }

  /** Feeds one encode time (ms); returns the (possibly new) mode. */
  feed(encodeMs: number, nowMs: number): ConcreteCaptureMode {
    const windowSize = this.options.windowSize ?? 30;
    const dropRatio = this.options.dropRatio ?? 0.7;
    const climbRatio = this.options.climbRatio ?? 0.4;
    const minDwellMs = this.options.minDwellMs ?? 2000;

    this.window.push(encodeMs);
    if (this.window.length > windowSize) this.window.shift();
    if (this.window.length < windowSize) return this.active; // warm-up

    const mean = this.window.reduce((a, b) => a + b, 0) / this.window.length;
    const index = COST_ORDER.indexOf(this.active);
    const budget = CAPTURE_BUDGET_MS[this.active];

    if (nowMs - this.lastSwitchMs < minDwellMs) return this.active;

    // Drop one step when the window busts the current budget.
    if (mean > dropRatio * budget) {
      if (index > 0) {
        this.active = COST_ORDER[index - 1];
        this.lastSwitchMs = nowMs;
        this.window = [];
      }
      return this.active;
    }

    // Climb one step when the NEXT mode's budget has clear headroom.
    const up = COST_ORDER[index + 1];
    if (up !== undefined && mean < climbRatio * CAPTURE_BUDGET_MS[up]) {
      this.active = up;
      this.lastSwitchMs = nowMs;
      this.window = [];
    }
    return this.active;
  }

  /** Honest badge copy: the capture the publisher is actually running. */
  badge(): string {
    return `adaptive · ${CAPTURE_SPECS[this.active].label}`;
  }
}
