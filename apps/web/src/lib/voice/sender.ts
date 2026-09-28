/**
 * Voice sender: capture → 20 ms windows → RMS/DTX gate → WebCodecs Opus
 * (16 kHz mono, ~24 kbps) → QOV AUDIO chunks (spec §5.3 alternate-codec
 * passthrough) → QovStreamSender batching → [u8 sid][u8 audio][QOVP]
 * envelopes over the SFU connection.
 *
 * Ported from qov-sp call.ts startMic (handoff §6). The loss simulator wraps
 * the outgoing envelope path so DTX suppression stays demonstrable under loss
 * (M1 gate). Speaking announcements ride the control channel — the SFU never
 * derives them from media.
 */

import { DtxGate, LossSim, MULTIRATE, SpeakingAnnouncer, computeRms } from '@qord/voice';
import { Verbs, writeMediaEnvelope } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovEncoder, QovStreamSender } from '@qord/qov';
import { toBase64 } from './media-utils';
import type { MicCapture } from './capture';

const AUDIO_MEDIA_TYPE = 1; // envelope mediaType byte: 0 video, 1 audio
const DTX_RMS_THRESHOLD = 0.004; // ~-48 dBFS, under browser AGC noise floors

export type VoiceMode = 'vad' | 'ptt';

export interface VoiceSenderStats {
  windowsFramed: number;
  chunksSent: number;
  chunksSuppressed: number;
  suppressedBytes: number;
  packetsDroppedByLoss: number;
}

export interface VoiceSenderOptions {
  sid: number;
  dtx: boolean;
  mode: VoiceMode;
  /** Outgoing envelope drop probability (loss simulator, 0 = off). */
  lossRate?: number;
  /** Push-to-talk hold state probe (keybind owner: the UI). */
  pttHeld?: () => boolean;
  onError?: (message: string) => void;
}

export class VoiceSender {
  private readonly gate = new DtxGate(DTX_RMS_THRESHOLD);
  private readonly loss: LossSim;
  private readonly streamSender: QovStreamSender;
  private readonly qov: QovEncoder;
  private readonly audioEncoder: AudioEncoder;
  private readonly pending: number[] = [];
  private readonly rmsQueue: number[] = [];
  private readonly announcer = new SpeakingAnnouncer();
  private unsubscribe: (() => void) | null = null;
  private speaking = false;
  /** The audio sid this sender transmits on — mutable because the combined
   * camera path suspends the original and a fresh one is allocated when the
   * combined publish tears down. */
  private sid: number;
  /** When set, transmitted (gate-open) Opus windows are handed here instead
   * of this sender's own sid — the combined video publisher interleaves
   * them into its stream. DTX/PTT gating and speaking announcements are
   * unaffected: they happen before the sink branch. */
  private sink: ((packet: Uint8Array, timestampUs: number) => void) | null = null;

  readonly stats: VoiceSenderStats = {
    windowsFramed: 0,
    chunksSent: 0,
    chunksSuppressed: 0,
    suppressedBytes: 0,
    packetsDroppedByLoss: 0,
  };

  constructor(
    private readonly connection: SfuConnection,
    private readonly options: VoiceSenderOptions,
  ) {
    this.sid = options.sid;
    this.gate.enabled = options.dtx;
    this.loss = new LossSim(options.lossRate ?? 0);
    this.streamSender = new QovStreamSender((packet) => this.sendEnvelope(packet));

    // Audio-only framing encoder: no video header is needed on the SFU path;
    // onChunk yields self-describing AUDIO chunks for the streaming sender.
    this.qov = new QovEncoder(160, 120, 30, 1, 0, 0x10, false, undefined, undefined, 1, MULTIRATE.sampleRate, false, false);
    this.qov.onChunk = (chunk) => {
      this.streamSender.sendChunk(chunk, true);
      this.stats.chunksSent++;
    };

    // The file header rides CONFIG (QOV-S §2.1) exactly like the video path
    // (clip-editor_20260924): the recorder refuses headerless sids, so this
    // announcement is what makes voice/music sids recordable at all.
    this.qov.writeHeader();
    this.connection.send(Verbs.config(this.options.sid, toBase64(this.qov.headerBytes())));

    this.audioEncoder = new AudioEncoder({
      output: (chunk) => this.handleEncodedChunk(chunk),
      error: (e) => this.options.onError?.(e.message),
    });
    this.audioEncoder.configure({
      codec: 'opus',
      sampleRate: MULTIRATE.sampleRate,
      numberOfChannels: 1,
      bitrate: MULTIRATE.opusBitrate,
    });
  }

  /** Consumes a live capture; the sender owns stopping it. */
  attach(capture: MicCapture): void {
    this.unsubscribe = capture.onSamples((samples) => {
      for (let i = 0; i < samples.length; i++) this.pending.push(samples[i]);
      // One 20 ms Opus frame at 16 kHz per window (call.ts cadence).
      while (this.pending.length >= MULTIRATE.windowSamples) {
        const data = new Float32Array(this.pending.splice(0, MULTIRATE.windowSamples));
        this.frameWindow(data);
      }
    });
  }

  private frameWindow(data: Float32Array): void {
    this.stats.windowsFramed++;
    const rms = computeRms(data);
    this.rmsQueue.push(rms);

    const pttHeld = this.options.pttHeld?.() ?? false;
    // Speaking follows actual loudness (or a held PTT), independent of DTX
    // suppression — rings show intent, not just transmitted audio.
    const speakingNow = pttHeld || (this.options.mode === 'vad' && rms >= DTX_RMS_THRESHOLD);
    const announce = this.announcer.feed(speakingNow);
    if (announce !== null) {
      this.speaking = announce === 'on';
      try {
        this.connection.send(Verbs.speaking(announce === 'on'));
      } catch {
        // connection closing; audio path will surface the failure too
      }
    }

    // PTT closed behaves as forced silence (keepalive still applies); PTT
    // held always transmits; VAD defers to the gate (no-op when DTX is off).
    const gateOpen =
      this.options.mode === 'ptt'
        ? pttHeld
          ? true
          : this.gate.process(0)
        : this.gate.process(rms);
    this.gateDecisions.push(gateOpen);

    const ad = new AudioData({
      format: 'f32-planar',
      sampleRate: MULTIRATE.sampleRate,
      numberOfFrames: data.length,
      numberOfChannels: 1,
      timestamp: Math.round(performance.now() * 1000),
      data,
    });
    this.audioEncoder.encode(ad);
    ad.close();
  }

  /** Gate decisions aligned 1:1 with encoder outputs (call.ts rmsQueue). */
  private readonly gateDecisions: boolean[] = [];

  private handleEncodedChunk(chunk: EncodedAudioChunk): void {
    const gateOpen = this.gateDecisions.shift() ?? true;
    if (!gateOpen) {
      this.stats.chunksSuppressed++;
      this.stats.suppressedBytes += chunk.byteLength;
      return;
    }
    const packet = new Uint8Array(chunk.byteLength);
    chunk.copyTo(packet);
    if (this.sink) {
      this.sink(packet, chunk.timestamp);
      return;
    }
    this.qov.encodeAudioOpus(packet, chunk.timestamp);
  }

  /** Redirects transmitted audio into the combined video publisher (mixed-
   * recordings_20260925); null restores this sender's own sid. */
  setSink(sink: ((packet: Uint8Array, timestampUs: number) => void) | null): void {
    if (sink) {
      this.sink = sink;
      this.streamSender.flushAudioBatch(); // nothing pending goes out stale
      return;
    }
    this.sink = null;
  }

  /** Points the sender at a freshly (re)published audio sid. */
  updateSid(sid: number): void {
    this.sid = sid;
  }

  setDtx(enabled: boolean): void {
    this.gate.enabled = enabled;
  }

  setLossRate(rate: number): void {
    (this.loss as unknown as { rate: number }).rate = rate;
  }

  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.streamSender.flushAudioBatch();
    try {
      this.audioEncoder.close();
    } catch {
      // already closed on encoder error
    }
    if (this.speaking) {
      this.speaking = false;
      try {
        this.connection.send(Verbs.speaking(false));
      } catch {
        // connection already closing
      }
    }
  }

  private sendEnvelope(packet: Uint8Array): void {
    if (!this.loss.decide()) {
      this.stats.packetsDroppedByLoss++;
      return;
    }
    this.connection.sendMedia(writeMediaEnvelope(this.sid, AUDIO_MEDIA_TYPE, packet));
  }
}
