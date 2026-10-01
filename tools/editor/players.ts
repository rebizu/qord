/**
 * Editor segment players (editor-polish_20260925 phase 1, extracted
 * verbatim from page.ts): the SegmentPlayer implementations the playback
 * director activates — video decodes toward the mapped source position and
 * paints the latest frame; audio pre-schedules its trimmed slice through
 * WebAudio with fade/crossfade envelopes.
 */
import type { EditSegment, SegmentPlayer, PaintRect } from '@qord/editor';
import { frameIndexAt, type AudioTrack, type SourceMedia } from './sources';

/** Video: decodes toward the mapped source position, paints the latest frame
 * (in-flight guard — a slow decode never paints out of order). */
export class SegmentVideoPlayer implements SegmentPlayer {
  readonly segment: EditSegment;
  private readonly media: SourceMedia;
  private readonly offscreen: OffscreenCanvas;
  private readonly octx: OffscreenCanvasRenderingContext2D;
  private decoding = false;
  private latest: ImageData | null = null;

  constructor(segment: EditSegment, media: SourceMedia) {
    this.segment = segment;
    this.media = media;
    const header = media.decoder.getHeader();
    const w = header?.width ?? 160;
    const h = header?.height ?? 120;
    this.offscreen = new OffscreenCanvas(w, h);
    this.octx = this.offscreen.getContext('2d') as OffscreenCanvasRenderingContext2D;
  }

  seek(us: number): void {
    void this.decodeTo(us);
  }

  private async decodeTo(us: number): Promise<void> {
    if (this.decoding) return;
    this.decoding = true;
    try {
      const stats = this.media.decoder.getFileStats();
      const target = stats ? frameIndexAt(stats, us, this.media.t0Us) : 0;
      const frame = await this.media.decoder.decodeFrame(target);
      if (frame) {
        const w = this.offscreen.width;
        const h = this.offscreen.height;
        this.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), w, h), 0, 0);
        this.latest = this.octx.getImageData(0, 0, w, h);
      }
    } finally {
      this.decoding = false;
    }
  }

  paint(ctx: CanvasRenderingContext2D, rect: PaintRect, alpha = 1): void {
    if (!this.latest) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      this.offscreen as unknown as CanvasImageSource,
      rect.x, rect.y, rect.width, rect.height,
    );
    ctx.globalAlpha = 1;
  }

  dispose(): void {}
}

/** Audio: builds one AudioBuffer for the trim at activation and schedules it;
 * seek = restart the buffer at the mapped offset. EDL v4
 * (editor-share-mix_20261001): the chain is source → fade-envelope →
 * GainNode(base gain) → StereoPannerNode(pan) → destination — the static
 * mirror of segmentAudioParams (the envelope carries the fade half, the
 * nodes carry the base half), so preview and export cannot drift. */
export class SegmentAudioPlayer implements SegmentPlayer {
  readonly segment: EditSegment;
  private readonly track: AudioTrack;
  private readonly ctx: AudioContext;
  private readonly chainGain: GainNode;
  private readonly panner: StereoPannerNode;
  private source: AudioBufferSourceNode | null = null;
  private envelope: GainNode | null = null;
  private startedAtCtxTime: number | null = null;

  constructor(segment: EditSegment, track: AudioTrack, ctx: AudioContext, destination: AudioNode) {
    this.segment = segment;
    this.track = track;
    this.ctx = ctx;
    this.chainGain = ctx.createGain();
    this.chainGain.gain.value = segment.gain ?? 1;
    this.panner = ctx.createStereoPanner();
    this.panner.pan.value = segment.pan ?? 0;
    this.chainGain.connect(this.panner);
    this.panner.connect(destination);
  }

  /** The live chain params (debug hooks / audio-chain assertions). */
  get chain(): { gain: number; pan: number } {
    return { gain: this.chainGain.gain.value, pan: this.panner.pan.value };
  }

  /** The trimmed PCM slice for this segment (samples are contiguous from 0). */
  private slice(): { buffer: AudioBuffer; trimFromUs: number } {
    const rate = this.track.rate;
    const from = Math.floor((this.segment.fromUs / 1e6) * rate);
    const to = Math.min(Math.floor((this.segment.toUs / 1e6) * rate), this.track.samples.length);
    const buffer = this.ctx.createBuffer(1, Math.max(1, to - from), rate);
    buffer.copyToChannel(this.track.samples.subarray(from, to), 0);
    return { buffer, trimFromUs: from };
  }

  seek(us: number): void {
    this.stopSource();
    const { buffer, trimFromUs } = this.slice();
    const offsetSec = Math.max(0, (us - this.segment.fromUs) / 1e6);
    if (offsetSec * this.track.rate >= buffer.length) return; // past the trim

    // Gain envelope: fades relative to the trim, crossfade ramp relative to
    // the segment's timeline start (both in µs).
    const seg = this.segment;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const gain = this.ctx.createGain();
    const t0 = this.ctx.currentTime + 0.03;
    const endSec = buffer.duration;
    const at = (us: number) => t0 + us / 1e6;
    const g = gain.gain;
    const fadeIn = seg.fadeInUs ?? 0;
    const fadeOut = seg.fadeOutUs ?? 0;
    const xfade = seg.transition?.kind === 'crossfade' ? seg.transition.us : 0;
    let startLevel = 1;
    if (fadeIn > 0 || xfade > 0) startLevel = 0;
    g.setValueAtTime(startLevel, t0);
    if (fadeIn > 0) g.linearRampToValueAtTime(1, at(fadeIn));
    if (xfade > 0) g.linearRampToValueAtTime(1, at(xfade));
    if (fadeOut > 0) {
      g.setValueAtTime(1, Math.max(t0, at(endSec * 1e6 - fadeOut)));
      g.linearRampToValueAtTime(0, at(endSec * 1e6));
    }
    source.connect(gain);
    gain.connect(this.chainGain);
    source.start(t0, offsetSec);
    this.source = source;
    this.envelope = gain;
    this.startedAtCtxTime = t0;
  }

  paint(): void {}

  private stopSource(): void {
    if (this.source) {
      try { this.source.stop(); } catch { /* already stopped */ }
      this.source.disconnect();
      this.source = null;
    }
    // The envelope is per-seek — disconnect it too, or scrubbing leaves one
    // live GainNode behind per seek (connected nodes are never collected).
    if (this.envelope) {
      this.envelope.disconnect();
      this.envelope = null;
    }
  }

  dispose(): void {
    this.stopSource();
    // The static chain is per-player: without this, every rebuild leaves
    // chainGain + panner connected to the destination forever.
    this.chainGain.disconnect();
    this.panner.disconnect();
  }
}
