/**
 * Dual-rung screen sender (M3, spec req 2): getDisplayMedia capture encoded
 * through the optimize-for-text preset from @qord/voice — rung 1 capped at
 * 1920×1080, rung 2 at 50% linear scale, quality 80, sRGB direct mode,
 * ~10 fps, 1 s keyframes. Same SimulcastRouter machinery as the camera
 * sender; every frame fans out to two QovEncoders, each with its own
 * QovStreamSender, sid, and seq/frame space. CONFIG rides the control
 * channel per rung and KEYFRAME announcements gate receiver rendering.
 */

import { SimulcastRouter, screenRungSpecs, SCREEN_PRESET, type Rung, type ScreenRungSpec } from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovEncoder, QovStreamSender } from '@qord/qov';
import { toBase64, writeVideoEnvelope } from './media-utils';

export interface ScreenRungInfo {
  sid: number;
  width: number;
  height: number;
}

export interface ScreenSenderStats {
  framesEncoded: number;
  keyframesSent: number;
}

export interface ScreenSenderOptions {
  /** Pre-allocated (published, kind=screen) sids: [rung1, rung2]. */
  sids: [number, number];
  /** The user stopped sharing from the browser picker UI. */
  onEnded?: () => void;
  onError?: (message: string) => void;
}

interface ScreenRungPipeline {
  sid: number;
  width: number;
  height: number;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  encoder: QovEncoder;
  stream: QovStreamSender;
  headerBase64: string;
}

export class ScreenSender {
  private router = new SimulcastRouter({ keyframeIntervalMs: SCREEN_PRESET.keyframeIntervalMs });
  private rungs: (ScreenRungPipeline | null)[] = [];
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private timerId: number | null = null;
  private running = false;
  /** Survival mode: the native rung is dropped — low rung only. */
  private survival = false;

  readonly stats: ScreenSenderStats = { framesEncoded: 0, keyframesSent: 0 };

  constructor(
    private readonly connection: SfuConnection,
    private readonly options: ScreenSenderOptions,
  ) {}

  /** Local screen element for the self-preview tile (owned by the sender). */
  get previewElement(): HTMLVideoElement | null {
    return this.video;
  }

  get rungInfo(): ScreenRungInfo[] {
    return this.rungs.map((r) => ({ sid: r.sid, width: r.width, height: r.height }));
  }

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('screen share unavailable: this browser cannot capture the display');
    }
    try {
      this.stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { max: SCREEN_PRESET.fpsCap } },
        audio: false,
      });
    } catch (e) {
      throw new Error(`screen share: ${describeGetDisplayMediaError(e)}`);
    }
    const [track] = this.stream.getVideoTracks();
    track?.addEventListener('ended', () => this.options.onEnded?.());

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

    const w = video.videoWidth || 1280;
    const h = video.videoHeight || 720;
    const [spec1, spec2] = screenRungSpecs(w, h);
    // Survival skips rung 1 entirely (sid 0 = never published).
    this.rungs = [
      this.options.sids[0] === 0 ? null : await this.openRung(this.options.sids[0], spec1),
      await this.openRung(this.options.sids[1], spec2),
    ];

    this.router.onFrame = (rung, _frameId, isKeyframe) => this.encodeFrame(rung, isKeyframe);
    this.router.onKeyframe = (rung, frameId) => {
      const pipeline = this.rungs[rung - 1];
      if (!pipeline) return;
      if (this.survival && rung === 1) return; // sid unpublished — stay quiet
      this.stats.keyframesSent++;
      this.sendHeader(pipeline); // header re-sent each keyframe (idempotent)
      this.connection.send(Verbs.keyframe(pipeline.sid, frameId));
    };

    this.running = true;
    // Timer-driven (not rAF): background tabs pause rAF and would silently
    // stop the stream for everyone else (see AGENTS.md M2 notes).
    const minFrameMs = Math.round(1000 / SCREEN_PRESET.fpsCap);
    let lastPush = -Infinity;
    this.timerId = window.setInterval(() => {
      if (!this.running) return;
      const now = performance.now();
      if (now - lastPush >= minFrameMs) {
        lastPush = now;
        this.router.push(now);
      }
    }, minFrameMs);
  }

  private async openRung(sid: number, spec: ScreenRungSpec): Promise<ScreenRungPipeline> {
    const canvas = new OffscreenCanvas(spec.width, spec.height);
    const encoder = new QovEncoder(
      spec.width, spec.height, spec.fpsCap, 1,
      0x04 /* has index */, 0x10 /* sRGB direct */,
      true /* compression */, spec.quality,
      undefined, 0, 0, false, false,
    );
    encoder.writeHeader();
    // Envelope writer reads the pipeline's sid at SEND time (survival
    // retargeting moves a live rung to a fresh sid).
    const pipeline: ScreenRungPipeline = {
      sid,
      width: spec.width,
      height: spec.height,
      canvas,
      // getImageData runs every frame — mark the canvas for CPU readback.
      ctx: canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D,
      encoder,
      stream: null as unknown as QovStreamSender,
      headerBase64: '',
    };
    pipeline.stream = new QovStreamSender((packet) => {
      this.connection.sendMedia(writeVideoEnvelope(pipeline.sid, packet));
    });
    pipeline.encoder.onChunk = (chunk) => pipeline.stream.sendChunk(chunk, false);

    // QOV-S §2.1: the file header rides the CONTROL channel as CONFIG
    // (base64) — re-sent on every keyframe so late subscribers initialize.
    pipeline.headerBase64 = toBase64(encoder.headerBytes());
    this.connection.send(Verbs.config(pipeline.sid, pipeline.headerBase64));

    return pipeline;
  }

  private sendHeader(pipeline: ScreenRungPipeline): void {
    this.connection.send(Verbs.config(pipeline.sid, pipeline.headerBase64));
  }

  private encodeFrame(rung: Rung, isKeyframe: boolean): void {
    if (!this.video) return;
    const pipeline = this.rungs[rung - 1];
    if (!pipeline) return;
    if (this.survival && rung === 1) return; // survival: low rung only
    pipeline.ctx.drawImage(this.video, 0, 0, pipeline.width, pipeline.height);
    const image = pipeline.ctx.getImageData(0, 0, pipeline.width, pipeline.height);
    const ts = Math.round(performance.now() * 1000);
    if (isKeyframe) pipeline.encoder.encodeKeyframe(image.data, ts);
    else pipeline.encoder.encodePFrame(image.data, ts);
    this.stats.framesEncoded++;
  }

  /** Live topology switch — mirrors VideoSender.setSurvival. */
  setSurvival(on: boolean): void {
    const was = this.survival;
    this.survival = on;
    if (was && !on) {
      if (this.rungs[0]) {
        this.rungs[0].headerSent = false;
        this.sendHeader(this.rungs[0]);
      }
      this.router.forceKeyframe();
    }
  }

  /** Points the native rung pipeline at a freshly published sid. */
  retargetNative(sid: number): void {
    const pipeline = this.rungs[0];
    if (!pipeline) return;
    pipeline.sid = sid;
    this.sendHeader(pipeline);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timerId !== null) clearInterval(this.timerId);
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    // Pause + detach before the panel unmounts the element: a playing
    // <video> yanked out of the document makes Chrome log an
    // interrupted-play() warning.
    this.video?.pause();
    if (this.video) this.video.srcObject = null;
    this.stream = null;
    this.video = null;
    this.rungs = [];
  }
}

/** getDisplayMedia rejections carry the real reason in `name`; surface it. */
function describeGetDisplayMediaError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'permission denied — pick a screen or window in the browser picker to share';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'nothing to share — no screen or window source available';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'the display is busy — close other capture apps, then try again';
    default:
      return e instanceof Error ? e.message : String(e);
  }
}
