/**
 * Watch-together sync math (watch-together_20260924): framework-free
 * helpers the watch stage uses to follow a presenter through room-relayed
 * WATCH lines. Pure functions — node-tested.
 */

export interface WatchRelayState {
  rec: number;
  posMs: number;
  playing: boolean;
  /** Server clock stamp: when posMs was true (same for every recipient). */
  atMs: number;
}

export interface WatchLocalCursor {
  /** The follower's own playback cursor (ms). */
  local: number;
  /** The follower's wall clock at measurement (ms). */
}

/**
 * The position a follower should be at, right now (`nowMs`): the relayed
 * position plus elapsed wall clock while playing; frozen while paused.
 */
export function expectedPosition(state: WatchRelayState, nowMs: number): number {
  if (!state.playing) return state.posMs;
  return state.posMs + Math.max(0, nowMs - state.atMs);
}

export interface DriftSample {
  local: number;
  relayed: number;
  playing: boolean;
}

/**
 * Whether the follower should snap to the presenter: only meaningful drift
 * (beyond `thresholdMs`) corrects — small jitter is smoothed instead of
 * yanking the viewer around.
 */
export function needsCorrection(sample: DriftSample, thresholdMs: number): boolean {
  return Math.abs(sample.local - sample.relayed) > thresholdMs;
}

/** The corrected cursor: snap to the relayed position. */
export function corrected(state: WatchRelayState, _cursor: WatchLocalCursor, _thresholdMs: number): number {
  return state.posMs;
}

/** Presenter heartbeat: relays at most every `intervalMs` while playing so
 * idle followers stay corrected without flooding the room. */
export function heartbeatDue(nowMs: number, lastSentMs: number, intervalMs = 5000): boolean {
  return nowMs - lastSentMs >= intervalMs;
}

/** Namespaced bundle for ergonomic import. */
export const watchSync = {
  expected: expectedPosition,
  needsCorrection,
  corrected,
  heartbeatDue,
};
