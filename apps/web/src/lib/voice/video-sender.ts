/**
 * Camera video sender (wasm-encoder_20261008 Phase 4): capture modes
 * (320×240@15 default, 320×240@30, 640×480@15, adaptive-by-encode-time)
 * behind the WASM encoder path, with the verbatim TS encoder as the
 * automatic fallback when WASM/SIMD is unavailable. Rung topology per mode
 * (packages/voice cameraRungs): 240p → [1, 2], 480p → [3, 1, 2]; survival
 * → [2] only. Combined publishes interleave the mic on EVERY rung sid, so
 * viewers on any rung hear the capture (session recordings keep only the
 * publisher's highest camera rung — RecordingManager). Merged subscriber
 * REPORTs still feed the @qord/qov adaptation ladder for rung-1 quality.
 */

import {
  SimulcastRouter,
  MULTIRATE,
  EncodeTimeAdapter,
  CAPTURE_SPECS,
  captureConstraints,
  type CaptureMode,
  type ConcreteCaptureMode,
  type Rung,
} from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovAdaptationController, QovEncoder, QovStreamSender } from '@qord/qov';
import { QovWasmEncoder, wasmAvailable } from '@qord/qov-wasm';
import { toBase64, VIDEO_MEDIA_TYPE } from './media-utils';

const QOV_PACKET_VIDEO = 0x00;
const ENVELOPE_MEDIA_AUDIO = 1;

export interface VideoRungInfo {
  sid: number;
  width: number;
  height: number;
}

export interface VideoSenderStats {
  framesEncoded: number;
  keyframesSent: number;
  currentQuality: number;
  /** The capture the sender is actually running (honest machinery copy). */
  capture: string;
  /** Measured wall time of the last frame's full ladder encode (ms) — the
   * machinery panel's encode-time row (honesty is the brand). */
  lastEncodeMs: number;
}

export interface VideoSenderOptions {
  /** Published rung sids (from cameraRungs): [{ rung, sid }]; a 0 sid is
   * never opened. The list IS the topology — survival passes [{2, sid}]. */
  rungs: Array<{ rung: Rung; sid: number }>;
  /** Combined publish (mixed-recordings_20260925): the mic capture rides
   * EVERY rung sid (interleaved Opus windows), so viewers on any rung hear
   * the capture and each recorded track classifies `mixed`. */
  combined?: boolean;
  /** Camera device pick (settings-screen_20261005). */
  deviceId?: string | null;
  /** Capture mode (this track). Non-240p15 modes require the WASM path —
   * the caller degrades to '240p15' when wasm is unavailable. */
  mode: CaptureMode;
  /** Adaptation-driven topology change (240p ↔ 480p inside 'adaptive'):
   * the session tears the sender down and rebuilds it in the new shape. */
  onTopologyChange?: (mode: ConcreteCaptureMode) => void;
  onError?: (message: string) => void;
}

interface RungPipeline {
  rung: Rung;
  sid: number;
  width: number;
  height: number;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  encoder: QovEncoder | QovWasmEncoder;
  stream: QovStreamSender;
  headerBase64: string;
  headerSent: boolean;
}

/** The ladder's per-rung pipeline dimensions (spec: 1 = 320×240,
 * 2 = 160×120, 3 = 640×480). */
const RUNG_DIMS: Record<Rung, { width: number; height: number }> = {
  1: { width: 320, height: 240 },
  2: { width: 160, height: 120 },
  3: { width: 640, height: 480 },
};

export class VideoSender {
  private router = new SimulcastRouter({ keyframeIntervalMs: 1000 });
  private ladder = new QovAdaptationController(60, 1000);
  private rungs: (RungPipeline | null)[] = [];
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private running = false;
  /** Encode-time adaptation — constructed only in 'adaptive' mode. */
  private adapter: EncodeTimeAdapter | null = null;
  /** The concrete capture the sender is running (adaptive resolves here). */
  private concrete: ConcreteCaptureMode;

  readonly stats: VideoSenderStats;

  constructor(
    private readonly connection: SfuConnection,
    private readonly options: VideoSenderOptions,
  ) {
    // Only 'adaptive' moves on its own; fixed modes are the user's pin.
    this.concrete = options.mode === 'adaptive' ? '240p15' : options.mode;
    this.adapter = options.mode === 'adaptive' ? new EncodeTimeAdapter() : null;
    this.stats = {
      framesEncoded: 0,
      keyframesSent: 0,
      currentQuality: 60,
      capture: CAPTURE_SPECS[this.concrete].label,
      lastEncodeMs: 0,
    };
    this.ladder.onQualityChanged = (q) => {
      this.stats.currentQuality = Math.round(q);
      for (const p of this.rungs) p?.encoder.setQuality(Math.round(q));
    };
  }

  /** Local camera element for self-preview (owned by the sender). */
  get previewElement(): HTMLVideoElement | null {
    return this.video;
  }

  get rungInfo(): VideoRungInfo[] {
    return this.rungs.flatMap((r) => (r ? [{ sid: r.sid, width: r.width, height: r.height }] : []));
  }

  async start(): Promise<void> {
    // ideal-not-exact constraints (the Safari lesson): devices that cannot
    // hit the numbers still capture instead of failing the publish.
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('camera unavailable: device access needs HTTPS or localhost');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...captureConstraints(this.options.mode),
          ...(this.options.deviceId ? { deviceId: { exact: this.options.deviceId } } : {}),
        },
        audio: false,
      });
    } catch (e) {
      throw new Error(`camera: ${describeGumError(e)}`);
    }
    const video = document.createElement('video');
    video.srcObject = this.stream;
    video.muted = true;
    video.playsInline = true;
    // Dimensions come from metadata (not play() resolution), and play() is
    // fire-and-forget: the element is still detached here and the panel's
    // preview mount re-requests playback once it is in the document.
    if (video.readyState < 1) {
      await new Promise<void>((resolve) => { video.onloadedmetadata = () => resolve(); });
    }
    video.play().catch(() => { /* mount-time play() covers it */ });
    this.video = video;

    // The topology IS the rungs list (caller built it from cameraRungs).
    this.rungs = await Promise.all(
      this.options.rungs.map(({ rung, sid }) => (sid === 0 ? null : this.openRung(rung, sid))),
    );

    this.router.onFrame = (rung, _frameId, isKeyframe) => this.encodeFrame(rung, isKeyframe);
    this.router.onKeyframe = (rung, frameId) => {
      const pipeline = this.rungs.find((p) => p?.rung === rung);
      if (!pipeline) return;
      this.stats.keyframesSent++;
      this.sendHeader(pipeline); // header re-sent each keyframe (idempotent)
      this.connection.send(Verbs.keyframe(pipeline.sid, frameId));
    };

    this.running = true;
    // Timer-driven (not rAF): background tabs pause rAF, killing the stream
    // for everyone else; intervals keep ticking (throttled to ~1 fps by the
    // browser when hidden, which still serves keyframe keepalives).
    const minFrameMs = () => 1000 / CAPTURE_SPECS[this.concrete].fps;
    let lastPush = -Infinity;
    this.rafId = window.setInterval(() => {
      if (!this.running) return;
      const now = performance.now();
      if (now - lastPush >= minFrameMs()) {
        lastPush = now;
        this.router.push(now);
      }
    }, 1000 / CAPTURE_SPECS[this.concrete].fps);
  }

  /** The M2-era capture cap is superseded by the WASM path (spike verdict,
   * conductor/tracks/wasm-encoder_20261008/notes/spike.md): the WASM encoder
   * carries 640×480@15 and 320×240@30 inside frame budgets; the TS encoder
   * remains the fallback (240p15 combined still fits TS budgets). */
  private async openRung(rung: Rung, sid: number): Promise<RungPipeline> {
    const { width, height } = RUNG_DIMS[rung];
    const canvas = new OffscreenCanvas(width, height);
    // Combined mode declares the real audio fields (mono 16 kHz) — the
    // honest header is what makes the recorded file classify `mixed` and
    // what lets players extract the audio track.
    const audio = this.options.combined === true;
    const fps = CAPTURE_SPECS[this.concrete].fps;
    const quality = 60;
    const makeArgs = [width, height, fps, 1, 0x04 /* has index */, 0x10 /* YUV420 */,
      true /* compression */, quality, undefined, audio ? 1 : 0, audio ? MULTIRATE.sampleRate : 0,
      false, false] as const;
    // WASM path when the module loaded; any surprise falls back to the
    // verbatim TS encoder (conformance reference) rather than failing.
    let encoder: QovEncoder | QovWasmEncoder;
    if (wasmAvailable()) {
      try {
        encoder = new QovWasmEncoder(...makeArgs);
      } catch {
        encoder = new QovEncoder(...makeArgs);
      }
    } else {
      encoder = new QovEncoder(...makeArgs);
    }
    encoder.writeHeader();
    // The envelope writer reads the pipeline's sid at SEND time — survival
    // retargeting must be able to move a live rung to a fresh sid.
    const pipeline: RungPipeline = {
      rung,
      sid,
      width,
      height,
      canvas,
      // getImageData runs every frame — mark the canvas for CPU readback.
      ctx: canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D,
      encoder,
      stream: null as unknown as QovStreamSender,
      headerBase64: '',
      headerSent: true,
    };
    pipeline.stream = new QovStreamSender((packet) => {
      // The envelope mediaType stays honest per packet (0 video, 1 audio —
      // the browser convention): a combined sid carries both, and the
      // receiver routes on it.
      const mediaType = packet.length > 5 && packet[5] === QOV_PACKET_VIDEO
        ? VIDEO_MEDIA_TYPE
        : ENVELOPE_MEDIA_AUDIO;
      const envelope = new Uint8Array(2 + packet.length);
      envelope[0] = pipeline.sid;
      envelope[1] = mediaType;
      envelope.set(packet, 2);
      this.connection.sendMedia(envelope.buffer);
    });
    pipeline.headerBase64 = toBase64(encoder.headerBytes());
    pipeline.encoder.onChunk = (chunk) => pipeline.stream.sendChunk(chunk, false);

    // QOV-S §2.1: the file header rides the CONTROL channel as CONFIG
    // (base64) — re-sent on every keyframe so late subscribers initialize.
    this.connection.send(Verbs.config(pipeline.sid, pipeline.headerBase64));

    return pipeline;
  }

  private sendHeader(pipeline: RungPipeline): void {
    this.connection.send(Verbs.config(pipeline.sid, pipeline.headerBase64));
  }

  /** Combined mode: interleaves one gated, Opus-encoded mic window into
   * EVERY rung's stream (viewers on any rung hear the capture; each sid's
   * recorded file classifies mixed). Called per transmitted window (the
   * VoiceSender's DTX/PTT gate has already decided this audio is going
   * out); video chunks flush the pending audio batch first, so frame ids
   * stay ordered. Suppression windows never arrive — combined recordings
   * keep honest DTX gaps. */
  feedAudio(packet: Uint8Array, timestampUs: number): void {
    if (!this.options.combined) return;
    for (const pipeline of this.rungs) {
      pipeline?.encoder.encodeAudioOpus(packet, timestampUs);
    }
  }

  private encodeFrame(rung: Rung, isKeyframe: boolean): void {
    if (!this.video) return;
    const pipeline = this.rungs.find((p) => p?.rung === rung);
    if (!pipeline) return;
    pipeline.ctx.drawImage(this.video, 0, 0, pipeline.width, pipeline.height);
    const image = pipeline.ctx.getImageData(0, 0, pipeline.width, pipeline.height);
    const ts = Math.round(performance.now() * 1000);
    const t0 = performance.now();
    if (isKeyframe) pipeline.encoder.encodeKeyframe(image.data, ts);
    else pipeline.encoder.encodePFrame(image.data, ts);
    const encodeMs = performance.now() - t0;
    this.stats.framesEncoded++;
    this.stats.lastEncodeMs = Math.round(encodeMs * 10) / 10;

    // 'adaptive' only: the rolling window watches the LADDER cost (all
    // pipelines per pushed frame — the real frame-period load). A same-
    // topology switch (fps) applies live; a topology change (240p ↔ 480p)
    // hands the new mode to the session for a teardown+rebuild.
    if (this.adapter) {
      this.pendingEncodeMs += encodeMs;
      if (rung === 2 || (rung === 1 && !this.rungs.some((p) => p?.rung === 2))) {
        const total = this.pendingEncodeMs;
        this.pendingEncodeMs = 0;
        const before = this.concrete;
        const decided = this.adapter.feed(total, performance.now());
        if (decided !== before) {
          this.concrete = decided;
          this.stats.capture = CAPTURE_SPECS[decided].label;
          const oldTopology = before === '480p15';
          const newTopology = decided === '480p15';
          if (oldTopology !== newTopology) this.options.onTopologyChange?.(decided);
        }
      }
    }
  }

  private pendingEncodeMs = 0;

  /** Merged REPORT relayed by the SFU → adaptation ladder → rung-1 quality. */
  onReport(lossPercent: number, rttMs: number, bufferMs: number): void {
    this.ladder.onReport(lossPercent, rttMs, bufferMs, 33, 1.0);
  }

  stop(): Promise<void> {
    this.running = false;
    if (this.rafId !== null) clearInterval(this.rafId);
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    // Pause + detach before the panel unmounts the element: a playing
    // <video> yanked out of the document makes Chrome log an
    // interrupted-play() warning.
    this.video?.pause();
    if (this.video) this.video.srcObject = null;
    this.stream = null;
    this.video = null;
    this.rungs = [];
    return Promise.resolve();
  }
}

/** getUserMedia rejections carry the real reason in `name`; surface it. */
function describeGumError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'permission denied — allow camera for this site (padlock / camera icon in the address bar), then try again';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'no camera found';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'camera is busy — close other apps using it, then try again';
    case 'OverconstrainedError':
      return 'camera does not support the requested capture size';
    default:
      return e instanceof Error ? e.message : String(e);
  }
}
