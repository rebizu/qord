/**
 * Dual-rung video sender (handoff §2 job 2): each camera frame fans out to
 * two QovEncoders — rung 1 (native capture size) and rung 2 (160×120 floor) —
 * each with its own QovStreamSender, sid, and seq/frame space. Keyframes are
 * forced every ~1 s and announced on the control channel. Merged subscriber
 * REPORTs (relayed by the SFU) feed the @qord/qov adaptation ladder, which
 * drives rung-1 quality.
 */

import { SimulcastRouter, MULTIRATE } from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovAdaptationController, QovEncoder, QovStreamSender } from '@qord/qov';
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
}

export interface VideoSenderOptions {
  /** Pre-allocated (published) sids: [rung1, rung2]. A 0 sid is never
   * opened — survival passes 0 for rung 1, combined mode for rung 2. */
  sids: [number, number];
  /** Combined publish (mixed-recordings_20260925): ONE video sid whose
   * encode loop interleaves the mic capture — the recorded file carries
   * both media. The header declares the real audio fields so the probe
   * classifies the recording `mixed`. */
  combined?: boolean;
  /** Camera device pick (settings-screen_20261005): absent → browser
   * default; applied at the next camera start (live sessions keep their
   * capture). */
  deviceId?: string | null;
  onError?: (message: string) => void;
}

interface RungPipeline {
  sid: number;
  width: number;
  height: number;
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  encoder: QovEncoder;
  stream: QovStreamSender;
  headerBase64: string;
  headerSent: boolean;
}

const RUNG2_W = 160;

export class VideoSender {
  private router = new SimulcastRouter({ keyframeIntervalMs: 1000 });
  private ladder = new QovAdaptationController(60, 1000);
  private rungs: (RungPipeline | null)[] = [];
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private running = false;
  /** Survival mode (survival-mode_20260924): the native rung is dropped —
   * no encode, no announce, no packets; only the 160×120 floor flows. */
  private survival = false;

  readonly stats: VideoSenderStats = { framesEncoded: 0, keyframesSent: 0, currentQuality: 60 };

  constructor(
    private readonly connection: SfuConnection,
    private readonly options: VideoSenderOptions,
  ) {
    this.ladder.onQualityChanged = (q) => {
      this.stats.currentQuality = Math.round(q);
      this.rungs[0]?.encoder.setQuality(Math.round(q));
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
    // 320×240 @ ~15 fps: the JS QOV encoder at conference-call resolution —
    // dual-rung (2× encode) stays inside browser-tab budgets.
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('camera unavailable: device access needs HTTPS or localhost');
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: 320,
          height: 240,
          frameRate: 15,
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

    const w = video.videoWidth || 320;
    const h = video.videoHeight || 240;
    const rung2 = {
      w: Math.min(RUNG2_W, w),
      h: Math.round((Math.min(RUNG2_W, w) * h) / w),
    };

    // Rung 1: native capture size; rung 2: the 160×120 floor. Survival
    // skips rung 1 entirely (sid 0 = never published) — the low rung is
    // the only thing a survival sender emits. Combined mode is the inverse:
    // ONE sid carrying video + interleaved mic audio, no second rung.
    this.rungs = [
      this.options.sids[0] === 0 ? null : await this.openRung(this.options.sids[0], w, h),
      this.options.sids[1] === 0 ? null : await this.openRung(this.options.sids[1], rung2.w, rung2.h),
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
    // Timer-driven (not rAF): background tabs pause rAF, killing the stream
    // for everyone else; intervals keep ticking (throttled to ~1 fps by the
    // browser when hidden, which still serves keyframe keepalives).
    const minFrameMs = 66;
    let lastPush = -Infinity;
    this.rafId = window.setInterval(() => {
      if (!this.running) return;
      const now = performance.now();
      if (now - lastPush >= minFrameMs) {
        lastPush = now;
        this.router.push(now);
      }
    }, minFrameMs);
  }

  private async openRung(sid: number, width: number, height: number): Promise<RungPipeline> {
    const canvas = new OffscreenCanvas(width, height);
    // Combined mode declares the real audio fields (mono 16 kHz) — the
    // honest header is what makes the recorded file classify `mixed` and
    // what lets players extract the audio track (the video-only encoder's
    // zero-channel header lies by omission, not by us).
    const audio = this.options.combined === true;
    const encoder = new QovEncoder(
      width, height, 30, 1,
      0x04 /* has index */, 0x10 /* sRGB */,
      true /* compression */, 60,
      undefined, audio ? 1 : 0, audio ? MULTIRATE.sampleRate : 0, false, false,
    );
    encoder.writeHeader();
    // The envelope writer reads the pipeline's sid at SEND time — survival
    // retargeting must be able to move a live rung to a fresh sid.
    const pipeline: RungPipeline = {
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

  /** Combined mode: interleaves one gated, Opus-encoded mic window into the
   * rung's stream. Called per transmitted window (the VoiceSender's DTX/PTT
   * gate has already decided this audio is going out); the sender's video
   * chunks flush the pending audio batch first, so frame ids stay ordered.
   * Suppression windows never arrive — combined recordings keep honest DTX
   * gaps. */
  feedAudio(packet: Uint8Array, timestampUs: number): void {
    const pipeline = this.rungs[0];
    if (!pipeline || !this.options.combined) return;
    pipeline.encoder.encodeAudioOpus(packet, timestampUs);
  }

  private encodeFrame(rung: 1 | 2, isKeyframe: boolean): void {
    if (!this.video) return;
    const pipeline = this.rungs[rung - 1];
    if (!pipeline) return;
    if (this.survival && rung === 1) return; // survival: floor only
    pipeline.ctx.drawImage(this.video, 0, 0, pipeline.width, pipeline.height);
    const image = pipeline.ctx.getImageData(0, 0, pipeline.width, pipeline.height);
    const ts = Math.round(performance.now() * 1000);
    if (isKeyframe) pipeline.encoder.encodeKeyframe(image.data, ts);
    else pipeline.encoder.encodePFrame(image.data, ts);
    this.stats.framesEncoded++;
  }

  /** Merged REPORT relayed by the SFU → adaptation ladder → rung-1 quality. */
  onReport(lossPercent: number, rttMs: number, bufferMs: number): void {
    this.ladder.onReport(lossPercent, rttMs, bufferMs, 33, 1.0);
  }

  /** Live topology switch: on drops the native rung (the sid is being
   * unpublished by the session); off accepts the freshly published native
   * sid, re-announces its CONFIG and forces a keyframe so subscribers
   * resolve it immediately. Combined senders never live-switch — the
   * session tears them down and builds the survival topology instead. */
  setSurvival(on: boolean): void {
    if (this.options.combined) return;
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
