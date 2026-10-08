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
 * Optimize-for-text screen share preset (M3, spec req 2). UI content is
 * QOV's best case: no motion-grade frame rate needed, but text must stay
 * readable at the low rung — so the capture cap is high (1920×1080) and
 * quality sits at 80 with sRGB direct mode in the encoder.
 */
export const SCREEN_PRESET = {
  maxWidth: 1920,
  maxHeight: 1080,
  quality: 80,
  fpsCap: 10,
  keyframeIntervalMs: 1000,
} as const;

export interface ScreenRungSpec {
  rung: 1 | 2;
  width: number;
  height: number;
  quality: number;
  fpsCap: number;
  keyframeIntervalMs: number;
}

/**
 * Per-rung specs for a screen share of the given capture size: rung 1 is
 * the capture resolution capped at the preset maximum (aspect kept, so
 * portrait captures cap on the long axis); rung 2 is a 50% linear scale of
 * rung 1. Pure arithmetic — the browser-side ScreenSender turns these into
 * canvases/encoders.
 */
export function screenRungSpecs(
  captureWidth: number,
  captureHeight: number,
): [ScreenRungSpec, ScreenRungSpec] {
  const scale = Math.min(
    1,
    SCREEN_PRESET.maxWidth / captureWidth,
    SCREEN_PRESET.maxHeight / captureHeight,
  );
  const w1 = Math.max(1, Math.round(captureWidth * scale));
  const h1 = Math.max(1, Math.round(captureHeight * scale));
  const half = (v: number) => Math.max(1, Math.round(v / 2));
  return [
    {
      rung: 1, width: w1, height: h1,
      quality: SCREEN_PRESET.quality,
      fpsCap: SCREEN_PRESET.fpsCap,
      keyframeIntervalMs: SCREEN_PRESET.keyframeIntervalMs,
    },
    {
      rung: 2, width: half(w1), height: half(h1),
      quality: SCREEN_PRESET.quality,
      fpsCap: SCREEN_PRESET.fpsCap,
      keyframeIntervalMs: SCREEN_PRESET.keyframeIntervalMs,
    },
  ];
}

/**
 * Dual-rung simulcast frame router (v1: 2 rungs — native + 160×120 floor,
 * handoff §2 job 2). Each pushed frame fans out to both rungs with
 * independent frameId spaces; a keyframe is forced on the first frame and
 * every `keyframeIntervalMs`, and each keyframe emits an announcement for
 * the control channel (the SFU never derives keyframes from payloads).
 */
/** The simulcast ladder (wasm-encoder_20261008): 1 = 320×240,
 * 2 = 160×120 floor, 3 = 640×480 (highest). Screen shares use 1 and 2. */
export type Rung = 1 | 2 | 3;

export class SimulcastRouter {
  onFrame: ((rung: Rung, frameId: number, isKeyframe: boolean) => void) | null = null;
  onKeyframe: ((rung: Rung, frameId: number) => void) | null = null;

  private frameIds: Record<Rung, number> = { 1: 0, 2: 0, 3: 0 };
  private lastKeyframeMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: { keyframeIntervalMs?: number } = {}) {}

  /** Forces the very next push to be a keyframe on both rungs (survival
   * mode's re-published native rung needs one to restart cleanly). */
  forceKeyframe(): void {
    this.lastKeyframeMs = Number.NEGATIVE_INFINITY;
  }

  push(nowMs: number): void {
    const isKeyframe = nowMs - this.lastKeyframeMs >= (this.options.keyframeIntervalMs ?? 1000);
    if (isKeyframe) this.lastKeyframeMs = nowMs;

    // Cheap rungs encode+send first, the heavy 640×480 last. Screen
    // senders only open rungs 1 and 2 — the extra callback fires with no
    // pipeline attached and is guarded there (no encode, no send).
    for (const rung of [1, 2, 3] as const) {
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
  private current: Rung = 1;

  /** Re-anchors the picker to the tile's ACTUAL rung — releasing a pin (or
   * any path that moves the subscription outside the picker) leaves the
   * internal state stale; feeding a stale state churns switches (the wasm
   * live gate caught a release-at-rung-3 "climbing" 1→2→3). */
  resync(rung: Rung): void {
    this.current = rung;
  }

  feed(lossPercent: number): Rung {
    // One step per decision (3→2→1 on loss, back up on clean loss) — the
    // same hysteresis thresholds as the two-rung era, applied per step.
    if (this.current > 1 && lossPercent >= 10) this.current = (this.current - 1) as Rung;
    else if (this.current < 3 && lossPercent < 5) this.current = (this.current + 1) as Rung;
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

/** Manual per-tile rung override (honest-adaptation_20260923): 'auto' runs
 * the loss-driven adapter; a pinned rung (1 = native, 2 = 160×120)
 * suppresses it until 'auto' resumes. Badges state the cause honestly —
 * the product rule is that adaptation is visible, never hidden. */
export type RungMode = 'auto' | Rung;

export class RungOverride {
  private modes = new Map<string, RungMode>();

  set(key: string, mode: RungMode): void {
    this.modes.set(key, mode);
  }

  mode(key: string): RungMode {
    return this.modes.get(key) ?? 'auto';
  }

  /** True when the loss-driven adapter may move this tile. */
  canAdapt(key: string): boolean {
    return this.mode(key) === 'auto';
  }

  /** Tile badge text: 'pinned …' for manual overrides, 'low bw …' when
   * auto-adaptation is on the low rung, '' when nothing needs saying.
   * Kind-aware: camera rungs are native/160×120; screen rungs are
   * capture-capped/high-scale and half-scale — camera numbers on a screen
   * tile would be dishonest copy. */
  badge(key: string, activeRung: Rung, kind: 'camera' | 'screen' = 'camera'): string {
    const mode = this.mode(key);
    if (kind === 'screen') {
      if (mode !== 'auto') return mode === 1 ? 'pinned high' : 'pinned low';
      return activeRung === 2 ? 'low bw — low rung' : '';
    }
    if (mode !== 'auto') {
      return mode === 1 ? 'pinned native' : mode === 3 ? 'pinned 640×480' : 'pinned 160×120';
    }
    return activeRung === 2 ? 'low bw — 160×120' : activeRung === 3 ? '' : '';
  }
}

/** Survival mode (survival-mode_20260924): one global low-bandwidth flag,
 * layered above the per-tile RungOverride. On, it forces every video
 * subscription to the 160×120 floor regardless of pins and halves the
 * sender's uplink by publishing only the low rung. Off, everything
 * restores exactly as it was. The honest-badge rule applies to survival
 * too: tiles say 'survival …' while it forces them low. */
export class SurvivalMode {
  private on = false;

  constructor(private readonly overrides: RungOverride) {}

  setActive(active: boolean): void {
    this.on = active;
  }

  get active(): boolean {
    return this.on;
  }

  /** The subscription mode a tile should use right now: the floor wins
   * over any pin while survival is on. */
  effectiveMode(key: string): RungMode {
    return this.on ? 2 : this.overrides.mode(key);
  }

  /** The loss adapter may never bump a tile survival is holding down. */
  canAdapt(key: string): boolean {
    return !this.on && this.overrides.canAdapt(key);
  }

  /** Badge for a tile: survival copy while forcing, otherwise the tile's
   * own cause (pin / low-bw / none). Kind-aware like RungOverride. */
  badge(key: string, activeRung: Rung, kind: 'camera' | 'screen'): string {
    if (!this.on) return this.overrides.badge(key, activeRung, kind);
    return kind === 'screen' ? 'survival low' : 'survival 160×120';
  }

  /** Which sids a dual-rung publisher should have published right now:
   * [native, low] normally, low only under survival (uplink halves). */
  publishSids(sids: [number, number]): number[] {
    return this.on ? [sids[1]] : [sids[0], sids[1]];
  }

  /** The live topology change when the flag flips mid-publish: enabling
   * unpublishes the native rung sid, disabling re-publishes it, and no
   * change needs nothing. */
  switchTransition(
    sids: [number, number],
    previousOn: boolean,
    nowOn: boolean,
  ): { unpublish?: number; publish?: number } | null {
    if (previousOn === nowOn) return null;
    return nowOn ? { unpublish: sids[0] } : { publish: sids[0] };
  }
}

// Capture modes + encode-time adaptation (wasm-encoder_20261008 Phase 4).
export {
  CAPTURE_SPECS,
  CAPTURE_BUDGET_MS,
  cameraRungs,
  captureConstraints,
  EncodeTimeAdapter,
  type CaptureMode,
  type ConcreteCaptureMode,
  type CaptureSpec,
} from './capture';
