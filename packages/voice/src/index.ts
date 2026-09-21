/**
 * Node-testable voice logic for the qord sender path, ported from the
 * qov-sp call.ts pipeline (handoff §6 reuse map). No DOM/WebCodecs imports —
 * browser glue lives in apps/web/src/lib/voice/.
 */

/** 16 kHz mono speech (qov-streaming spec §5.3 capture profile). */
export const MULTIRATE = {
  sampleRate: 16000,
  /** One 20 ms Opus frame at 16 kHz. */
  windowSamples: 320,
  windowMs: 20,
  opusBitrate: 24000,
} as const;

/** Root mean square of a sample window — the DTX loudness measure. */
export function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Silence gate (DTX-style), ported from call.ts: windows quieter than the
 * threshold are suppressed at chunk level. ~-48 dBFS sits under browser AGC
 * noise floors. At least one keep-alive window per `keepAliveWindows` (~400 ms
 * at 20 ms windows) keeps liveness stats and the receiver's jitter chain
 * honest during long silences.
 */
export class DtxGate {
  enabled = true;

  private silentRun = 0;

  constructor(
    private readonly threshold = 0.004,
    private readonly keepAliveWindows = 20,
  ) {}

  /** Returns true when the window's chunk should be sent. */
  process(rms: number): boolean {
    if (!this.enabled) return true;
    const silent = rms < this.threshold;
    this.silentRun = silent ? this.silentRun + 1 : 0;
    return !(silent && this.silentRun % this.keepAliveWindows !== 0);
  }

  get isSilent(): boolean {
    return this.silentRun > 0;
  }
}

/**
 * Deterministic outgoing-envelope dropper for demos and the M1 gate
 * ("loss simulator shows DTX suppression"). Seeded so a demo run is
 * reproducible; 0% rate never drops.
 */
export class LossSim {
  private state: number;

  constructor(
    /** Drop probability, 0..1. */
    readonly rate: number,
    seed = 0x9e3779b9,
  ) {
    this.state = seed >>> 0 || 1;
  }

  /** Returns true when the envelope survives. */
  decide(): boolean {
    if (this.rate <= 0) return true;
    // xorshift32 — tiny, fast, deterministic per seed.
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state / 0x100000000 >= this.rate;
  }
}

/**
 * Decides the AudioContext play-time for a decoded audio chunk: always at
 * least `bufferMs` ahead of now, chained after the previous chunk when the
 * chain is still in the future (never overlaps, never plays in the past).
 */
export class PlaybackClock {
  private nextPlayAt = 0;

  constructor(private readonly bufferMs = 40) {}

  /** Returns the absolute time the chunk should start playing. */
  schedule(nowMs: number, durationMs: number): number {
    const startAt = Math.max(nowMs + this.bufferMs, this.nextPlayAt);
    this.nextPlayAt = startAt + durationMs;
    return startAt;
  }
}

/**
 * Turns a per-window "is speech" boolean into transition announcements
 ('on' / 'off' / null), holding 'on' through `holdWindows` silent windows
 (~300 ms at 20 ms) so short pauses don't flicker the ring.
 */
export class SpeakingAnnouncer {
  private speaking = false;
  private silentStreak = 0;

  constructor(
    private readonly holdWindows = 15,
    private readonly maxStreak = 1 << 20,
  ) {}

  feed(speakingNow: boolean): 'on' | 'off' | null {
    if (speakingNow) {
      this.silentStreak = 0;
      if (this.speaking) return null;
      this.speaking = true;
      return 'on';
    }
    if (!this.speaking) return null;
    this.silentStreak = Math.min(this.silentStreak + 1, this.maxStreak);
    if (this.silentStreak < this.holdWindows) return null;
    this.speaking = false;
    this.silentStreak = 0;
    return 'off';
  }
}

/**
 * Dual-rung simulcast frame router (v1: 2 rungs — native + 160×120 floor,
 * handoff §2 job 2). Each pushed frame fans out to both rungs with
 * independent frameId spaces; a keyframe is forced on the first frame and
 * every `keyframeIntervalMs`, and each keyframe emits an announcement for
 * the control channel (the SFU never derives keyframes from payloads).
 */
export class SimulcastRouter {
  onFrame: ((rung: 1 | 2, frameId: number, isKeyframe: boolean) => void) | null = null;
  onKeyframe: ((rung: 1 | 2, frameId: number) => void) | null = null;

  private frameIds: Record<1 | 2, number> = { 1: 0, 2: 0 };
  private lastKeyframeMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: { keyframeIntervalMs?: number } = {}) {}

  push(nowMs: number): void {
    const isKeyframe = nowMs - this.lastKeyframeMs >= (this.options.keyframeIntervalMs ?? 1000);
    if (isKeyframe) this.lastKeyframeMs = nowMs;

    for (const rung of [1, 2] as const)
    {
      const frameId = ++this.frameIds[rung];
      this.onFrame?.(rung, frameId, isKeyframe);
      if (isKeyframe) this.onKeyframe?.(rung, frameId);
    }
  }
}

/**
 * Viewer-side rung selection with hysteresis (spec: honest adaptation
 * without flapping): loss >= 10% drops to rung 2; only loss < 5% climbs
 * back to rung 1; anything in between keeps the current rung.
 */
export class RungPicker {
  private current: 1 | 2 = 1;

  feed(lossPercent: number): 1 | 2 {
    if (this.current === 1 && lossPercent >= 10) this.current = 2;
    else if (this.current === 2 && lossPercent < 5) this.current = 1;
    return this.current;
  }
}

/**
 * Render gate for rung switches and mid-GOP joins: frames render only after
 * the new rung announces a keyframe (handoff §2 job 4 — switches happen at
 * keyframes, never mid-GOP).
 */
export class KeyframeGate {
  private opened = false;

  lastKeyframeId: number | null = null;

  open(frameId: number): void {
    this.opened = true;
    this.lastKeyframeId = frameId;
  }

  canRender(): boolean {
    return this.opened;
  }
}
