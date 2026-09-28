/**
 * Voice receiver: per-publisher QovStreamReceiver reassembly → Opus packets →
 * WebCodecs AudioDecoder → AudioContext playback scheduled by the
 * @qord/voice PlaybackClock (never in the past, never overlapping).
 * The receiver only ever subscribes to audio sids it was told to subscribe
 * to; envelopes from publishers nobody subscribed to are ignored.
 */

import { PlaybackClock } from '@qord/voice';
import { Verbs, readMediaEnvelope } from '@qord/protocol';
import type { SfuConnection } from '@qord/protocol';
import { QovStreamReceiver, QoaDecoder } from '@qord/qov';
import { QOV_CHUNK_AUDIO_FLAG_OPUS } from '@qord/qov';

const AUDIO_MEDIA_TYPE = 1;

interface RemoteStream {
  /** Combined-sid stream (mixed-recordings): its audio envelopes arrive via
   * the VideoReceiver's subscription + audioSink — the media listener here
   * must skip them or the audio would play twice. */
  combined?: boolean;
  receiver: QovStreamReceiver;
  decoder: AudioDecoder;
  /** Pure-TS QOA path (bot-api_20260924): bot streams emit QOA-flagged
   * AUDIO chunks the WebCodecs opus decoder must not touch. */
  qoa: QoaDecoder;
  gain: GainNode;
  clock: PlaybackClock;
}

export interface VoiceReceiverStats {
  packetsReceived: number;
  chunksDecoded: number;
  chunksFailed: number;
}

export class VoiceReceiver {
  private readonly streams = new Map<number, RemoteStream>();
  private unsubscribe: (() => void) | null = null;

  readonly stats: VoiceReceiverStats = {
    packetsReceived: 0,
    chunksDecoded: 0,
    chunksFailed: 0,
  };

  constructor(
    private readonly connection: SfuConnection,
    private readonly ctx: AudioContext,
    /** Master output (deafen sets gain 0). */
    private readonly master: GainNode,
  ) {}

  async subscribe(sid: number): Promise<void> {
    if (this.streams.has(sid)) return;
    this.connection.send(Verbs.subscribe(sid, 'auto'));
    this.installStream(sid);
  }

  /** Playback machinery for a COMBINED video sid (mixed-recordings_20260925):
   * the mic audio rides the publisher's video sid, which the VideoReceiver
   * is subscribed to — so this installs the decode/playback path WITHOUT
   * sending SUBSCRIBE (a second SUBSCRIBE would clobber the video rung
   * record server-side). */
  ensureCombined(sid: number): void {
    if (this.streams.has(sid)) return;
    this.installStream(sid);
    this.streams.get(sid)!.combined = true;
  }

  /** Decodes + schedules one audio chunk from a combined sid (the
   * VideoReceiver's audioSink hands these over). */
  onCombinedChunk(sid: number, chunk: Uint8Array): void {
    this.onChunk(sid, chunk, true);
  }

  /** Tears a combined sid's playback down WITHOUT sending UNSUBSCRIBE —
   * the video subscription owns the wire, and the hard-disconnect path
   * (LEFT, no per-sid UNPUBLISHED relay) has no other hook (review fix:
   * combined streams used to leak a decoder + gain per incident). */
  releaseCombined(sid: number): void {
    const stream = this.streams.get(sid);
    if (!stream || !stream.combined) return;
    stream.receiver.stop();
    try {
      stream.decoder.close();
    } catch {
      // already closed
    }
    stream.gain.disconnect();
    this.streams.delete(sid);
    if (this.streams.size === 0) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
  }

  /** Creates the per-sid playback machinery (gain, clock, decoders,
   * reassembler) and registers it. Wire-level subscribe is the caller's
   * decision — audio sids subscribe here, combined sids ride the video
   * subscription. */
  private installStream(sid: number): void {
    const gain = this.ctx.createGain();
    gain.connect(this.master);
    const clock = new PlaybackClock(40);

    const stream: RemoteStream = {
      gain,
      clock,
      qoa: new QoaDecoder(),
      decoder: this.openDecoder(sid, (audio) => this.schedulePlayback(gain, clock, audio)),
      receiver: new QovStreamReceiver(
        (chunk, isAudio) => this.onChunk(sid, chunk, isAudio),
        // Control sink: NACK/PING/REPORT lines ride the same connection.
        (line) => this.connection.send(line),
        { frameIntervalMs: 20, deadlineCapMs: 60 },
      ),
    };
    stream.receiver.start();
    this.streams.set(sid, stream);

    if (this.unsubscribe === null) {
      this.unsubscribe = this.connection.media.add((data) => this.onMedia(data));
    }
  }

  unsubscribeFrom(sid: number): void {
    const stream = this.streams.get(sid);
    if (!stream) return;
    this.connection.send(Verbs.unsubscribe(sid));
    stream.receiver.stop();
    try {
      stream.decoder.close();
    } catch {
      // already closed
    }
    stream.gain.disconnect();
    this.streams.delete(sid);
    if (this.streams.size === 0) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
  }

  async stop(): Promise<void> {
    for (const sid of [...this.streams.keys()]) this.unsubscribeFrom(sid);
  }

  setStreamVolume(sid: number, volume: number): void {
    const stream = this.streams.get(sid);
    if (stream) stream.gain.gain.value = volume;
  }

  private onMedia(data: ArrayBuffer): void {
    const envelope = readMediaEnvelope(new Uint8Array(data));
    if (!envelope || envelope.mediaType !== AUDIO_MEDIA_TYPE) return;
    const stream = this.streams.get(envelope.sid);
    if (!stream || stream.combined) return;
    this.stats.packetsReceived++;
    stream.receiver.handlePacket(new Uint8Array(data).subarray(2));
  }

  private onChunk(sid: number, chunk: Uint8Array, isAudio: boolean): void {
    if (!isAudio) return;
    // AUDIO chunk (spec §5.3): [u8 type][u8 flags][u32 len][u32 ts][payload].
    // The flags byte names the codec: opus passthrough decodes via WebCodecs;
    // flags 0 is native QOA (the example bot's synthesized audio) and decodes
    // with the pure-TS QoaDecoder into direct buffer playback.
    if (chunk[1] === QOV_CHUNK_AUDIO_FLAG_OPUS) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const length = view.getUint32(2, false);
      const timestampUs = view.getUint32(6, false);
      const opus = chunk.subarray(10, 10 + length);
      this.stats.chunksDecoded++;
      try {
        this.streams.get(sid)?.decoder.decode(
          new EncodedAudioChunk({
            format: 'opus',
            timestamp: timestampUs,
            data: opus,
          }),
        );
      } catch {
        this.stats.chunksFailed++;
      }
      return;
    }
    if (chunk[1] === 0) this.onQoaChunk(sid, chunk);
  }

  private onQoaChunk(sid: number, chunk: Uint8Array): void {
    const stream = this.streams.get(sid);
    if (!stream) return;
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const length = view.getUint32(2, false);
    const frame = chunk.subarray(10, 10 + length);
    const decoded = stream.qoa.decodeFrame(frame);
    if (decoded === null || decoded.samples.length === 0 || decoded.header.samplerate === 0) {
      this.stats.chunksFailed++;
      return;
    }
    this.stats.chunksDecoded++;
    this.scheduleSamples(stream.gain, stream.clock, decoded.samples, decoded.header.samplerate);
  }

  /** Schedules decoded PCM directly (QOA path — no WebCodecs AudioData). */
  private scheduleSamples(gain: GainNode, clock: PlaybackClock, samples: Float32Array, sampleRate: number): void {
    const now = this.ctx.currentTime * 1000;
    const startMs = clock.schedule(now, (samples.length / sampleRate) * 1000);
    const buffer = this.ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(startMs / 1000);
  }

  private openDecoder(
    sid: number,
    output: (audio: AudioData) => void,
  ): AudioDecoder {
    const decoder = new AudioDecoder({
      output,
      error: (e) => console.error(`voice decoder (${sid}) error: ${e.message}`),
    });
    decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 });
    return decoder;
  }

  private schedulePlayback(gain: GainNode, clock: PlaybackClock, audio: AudioData): void {
    const now = this.ctx.currentTime * 1000;
    const startMs = clock.schedule(now, audio.duration * 1000);
    // WebCodecs hands us f32-planar frames; play them through a buffer source.
    const buffer = this.ctx.createBuffer(1, audio.numberOfFrames, audio.sampleRate);
    const copy = new Float32Array(audio.numberOfFrames);
    // f32-planar, single channel: copy directly.
    audio.copyTo(copy, { planeIndex: 0, format: 'f32-planar' });
    buffer.copyToChannel(copy, 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(startMs / 1000);
    audio.close();
  }
}
