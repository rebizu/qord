/**
 * Dual-rung video sender (handoff §2 job 2): each camera frame fans out to
 * two QovEncoders — rung 1 (native capture size) and rung 2 (160×120 floor) —
 * each with its own QovStreamSender, sid, and seq/frame space. Keyframes are
 * forced every ~1 s and announced on the control channel. Merged subscriber
 * REPORTs (relayed by the SFU) feed the @qord/qov adaptation ladder, which
 * drives rung-1 quality.
 */

import { SimulcastRouter } from '@qord/voice';
import { Verbs } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovAdaptationController, QovEncoder, QovStreamSender } from '@qord/qov';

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
  /** Random-sid allocation callback (same retry scheme as audio). */
  allocateSid: () => Promise<number>;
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
  headerSent: boolean;
}

const RUNG2_W = 160;
const RUNG2_H = 120;

export class VideoSender {
  private router = new SimulcastRouter({ keyframeIntervalMs: 1000 });
  private ladder = new QovAdaptationController(60, 1000);
  private rungs: RungPipeline[] = [];
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private running = false;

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

  get rungInfo(): VideoRungInfo[] {
    return this.rungs.map((r) => ({ sid: r.sid, width: r.width, height: r.height }));
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, frameRate: 30 },
      audio: false,
    });
    const video = document.createElement('video');
    video.srcObject = this.stream;
    video.muted = true;
    await video.play();
    this.video = video;

    const w = video.videoWidth || 640;
    const h = video.videoHeight || 480;
    const rung2 = {
      w: Math.min(RUNG2_W, w),
      h: Math.round((Math.min(RUNG2_W, w) * h) / w),
    };

    // Rung 1: native capture size; rung 2: the 160×120 floor.
    this.rungs = [
      await this.openRung(await this.options.allocateSid(), w, h),
      await this.openRung(await this.options.allocateSid(), rung2.w, rung2.h),
    ];

    this.router.onFrame = (rung, _frameId, isKeyframe) => this.encodeFrame(rung, isKeyframe);
    this.router.onKeyframe = (rung, frameId) => {
      this.stats.keyframesSent++;
      const pipeline = this.rungs[rung - 1]!;
      this.sendHeader(pipeline); // header re-sent each keyframe (idempotent)
      this.connection.send(Verbs.keyframe(pipeline.sid, frameId));
    };

    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.router.push(performance.now());
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  private async openRung(sid: number, width: number, height: number): Promise<RungPipeline> {
    const canvas = new OffscreenCanvas(width, height);
    const encoder = new QovEncoder(
      width, height, 30, 1,
      0x04 /* has index */, 0x10 /* sRGB */,
      true /* compression */, 60,
      undefined, 0, 0, false, false,
    );
    encoder.writeHeader();
    const stream = new QovStreamSender((packet) => {
      this.connection.sendMedia(
        writeVideoEnvelope(sid, packet),
      );
    });
    encoder.onChunk = (chunk) => stream.sendChunk(chunk, false);

    // The QOV file header rides the rung's media stream first; the receiver
    // initializes its streaming decoder from it (call.ts acceptHeader).
    const header = encoder.headerBytes();
    this.connection.sendMedia(writeVideoEnvelope(sid, header));

    return {
      sid,
      width,
      height,
      canvas,
      ctx: canvas.getContext('2d') as OffscreenCanvasRenderingContext2D,
      encoder,
      stream,
      headerSent: true,
    };
  }

  private sendHeader(pipeline: RungPipeline): void {
    this.connection.sendMedia(writeVideoEnvelope(pipeline.sid, pipeline.encoder.headerBytes()));
  }

  private encodeFrame(rung: 1 | 2, isKeyframe: boolean): void {
    if (!this.video) return;
    const pipeline = this.rungs[rung - 1]!;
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

  async stop(): Promise<void> {
    this.running = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.video = null;
    this.rungs = [];
  }
}

const VIDEO_MEDIA_TYPE = 0;

function writeVideoEnvelope(sid: number, packet: Uint8Array): ArrayBuffer {
  const envelope = new Uint8Array(2 + packet.length);
  envelope[0] = sid;
  envelope[1] = VIDEO_MEDIA_TYPE;
  envelope.set(packet, 2);
  return envelope.buffer;
}
