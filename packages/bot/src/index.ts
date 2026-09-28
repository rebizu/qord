/**
 * QordBot (bot-core_20260925): the reusable bot core extracted from the
 * example bot. Encapsulates the wiring every voice bot needs —
 *
 *   nameless JOIN + AUTH (the correction announces `bot=1` to the room),
 *   single-audio-sid PUBLISH + CONFIG header announcement,
 *   timer-driven PcmSource pump → QovEncoder.encodeAudio (QOA) →
 *   QovStreamSender → [u8 sid][u8 audio][QOVP] envelopes,
 *   speaking announcer, EOS unpublish, idempotent close.
 *
 * The timer (never rAF — background tabs suspend rAF and would silently
 * stop the stream for everyone) and the nameless join are the two traps
 * this class exists to get right once.
 */

import { SfuConnection, Verbs, awaitIdent, writeMediaEnvelope } from '@qord/protocol';
import { MULTIRATE, SpeakingAnnouncer } from '@qord/voice';
import { QovEncoder, QovStreamSender } from '@qord/qov';
import type { PcmSource } from '@qord/bot-media';

export interface QordBotOptions {
  url: string;
  /** The one-time `bot_` token from BOT_MINT / POST /bots. */
  token: string;
  /** Media sid for the audio publication (default 7). */
  sid?: number;
  /** Room to join (default 'general'). */
  room?: string;
  /** Frame cadence in ms (default 100 = 1600 samples at 16 kHz). */
  frameMs?: number;
  /** Wire the SpeakingAnnouncer on/off relay (default true). */
  speakingAnnouncer?: boolean;
  /** Overridable for node tests; defaults to the global WebSocket. */
  socketFactory?: (url: string) => WebSocket;
}

export interface QordBotIdentity {
  user: number;
  name: string;
  discrim: string;
  role: 'bot';
}

/** Mixed mode (mixed-recordings_20260925): the video half of a combined
 * publish. `frameAt(tick)` returns the pixels for the tick-th frame, or
 * null to skip video for that tick (audio keeps flowing). */
export interface MixedVideoSource {
  width: number;
  height: number;
  fps: number;
  frameAt(tick: number): Uint8ClampedArray | null;
}

const QOV_PACKET_VIDEO = 0x00;
/** Envelope mediaType byte — the browser convention (0 video, 1 audio). */
const ENVELOPE_MEDIA_VIDEO = 0;
const ENVELOPE_MEDIA_AUDIO = 1;

export class QordBot {
  private connection!: SfuConnection;
  private identity!: QordBotIdentity;
  private options!: Required<Pick<QordBotOptions, 'sid' | 'room' | 'frameMs' | 'speakingAnnouncer'>>;
  private pump: ReturnType<typeof setInterval> | null = null;
  private playResolve: (() => void) | null = null;
  private published = false;
  private closed = false;

  private constructor() {}

  /** Performs the bot handshake and returns the resolved identity.
   * Rejects (and tears the socket down) when the account is not a bot —
   * bots are voice-only, and everything downstream depends on the flag. */
  static async connect(options: QordBotOptions): Promise<QordBot> {
    const bot = new QordBot();
    bot.options = {
      sid: options.sid ?? 7,
      room: options.room ?? 'general',
      frameMs: options.frameMs ?? 100,
      speakingAnnouncer: options.speakingAnnouncer ?? true,
    };
    const conn = new SfuConnection({
      url: options.url,
      room: bot.options.room,
      name: '', // nameless: pre-AUTH sessions are anonymous, so the AUTH
      // correction announces `JOINED name=… bot=1`. Joining WITH a name
      // would suppress the correction and rooms would never learn the flag.
      token: options.token,
      socketFactory: options.socketFactory,
    });
    bot.connection = conn;
    const identPromise = awaitIdent(conn);
    await conn.connect();
    const ident = await identPromise;
    if (!ident || ident.role !== 'bot') {
      await conn.close();
      throw new Error(
        ident ? `token belongs to ${ident.name}#${ident.discrim} (role=${ident.role}) — not a bot; mint one via BOT_MINT`
              : 'no identity announced — the token did not resolve to a bot account',
      );
    }
    bot.identity = { user: ident.user, name: ident.name, discrim: ident.discrim, role: 'bot' };
    return bot;
  }

  get id(): QordBotIdentity {
    return this.identity;
  }

  /** Publishes the audio sid and pumps `source` through the QOA path until
   * end-of-stream (or `stop()`). Resolves with the number of QOA frames
   * encoded when playback ends. */
  async play(source: PcmSource): Promise<number> {
    if (this.closed) throw new Error('bot is closed');
    if (this.pump) throw new Error('play() already running');
    const { sid } = this.options;
    // Voice-only publish: exactly one audio sid, no CONFIG header needed by
    // the protocol (AUDIO chunks are self-describing) — but the CONFIG
    // announcement is what makes the sid RECORDABLE (clip-editor track).
    this.connection.send(Verbs.publish(sid, 'audio'));
    const qov = new QovEncoder(160, 120, 30, 1, 0, 0x10, false, undefined, undefined, 1, MULTIRATE.sampleRate, false, false);
    qov.writeHeader();
    this.connection.send(Verbs.config(sid, Buffer.from(qov.headerBytes() as Uint8Array<ArrayBuffer>).toString('base64')));
    const sender = new QovStreamSender((packet) =>
      this.connection.sendMedia(writeMediaEnvelope(sid, 1, packet)),
    );
    qov.onChunk = (chunk) => sender.sendChunk(chunk, true);
    this.published = true;

    const announcer = new SpeakingAnnouncer();
    if (this.options.speakingAnnouncer) {
      announcer.feed(false);
      const state = announcer.feed(true);
      if (state === 'on') this.connection.send(Verbs.speaking(true));
    }

    const frameSamples = Math.round((MULTIRATE.sampleRate * this.options.frameMs) / 1000);
    let frames = 0;
    await new Promise<void>((resolve) => {
      // stop() must resolve directly: clearing the interval alone would
      // deadlock the promise (no next tick ever fires) and drain the event
      // loop under a pending await.
      this.playResolve = resolve;
      this.pump = setInterval(() => {
        const pcm = source.readFrame();
        if (pcm === null) {
          this.stop();
          return;
        }
        qov.encodeAudio(pcm, Math.round(frames * frameSamples * (1e6 / MULTIRATE.sampleRate)));
        sender.flushAudioBatch(); // prompt playback beats batching for a bot
        frames++;
      }, this.options.frameMs);
    });
    source.close();
    // close() may have torn the socket down while this await was pending —
    // its own unpublish already ran; only speak/unpublish on a live socket.
    if (!this.closed) {
      if (this.options.speakingAnnouncer) this.connection.send(Verbs.speaking(false));
      // End-of-stream unpublish — finite sources end themselves.
      this.unpublish();
    }
    return frames;
  }

  /** Mixed publish (mixed-recordings_20260925): ONE sid carrying video
   * frames interleaved with the source's QOA audio. Still ONE audio PUBLISH
   * — bots are voice-only, and the SFU is envelope-only (it routes and
   * records by sid, never opening packets), so video chunk packets ride the
   * audio sid untouched. The CONFIG header is honest: real dims AND real
   * audio fields (mono 16 kHz) — the header is what makes the sid
   * recordable and what lets players extract the audio track. Envelope
   * mediaType stays honest per packet (browser convention: 0 video,
   * 1 audio). */
  async playMixed(source: PcmSource, video: MixedVideoSource): Promise<number> {
    if (this.closed) throw new Error('bot is closed');
    if (this.pump) throw new Error('play() already running');
    const { sid } = this.options;
    this.connection.send(Verbs.publish(sid, 'audio'));
    const qov = new QovEncoder(video.width, video.height, video.fps, 1, 0x04 | 0x10, 0x10, true, 50,
      undefined, 1, MULTIRATE.sampleRate, false, false);
    qov.writeHeader();
    this.connection.send(Verbs.config(sid, Buffer.from(qov.headerBytes() as Uint8Array<ArrayBuffer>).toString('base64')));
    const sender = new QovStreamSender((packet) =>
      this.connection.sendMedia(writeMediaEnvelope(
        sid,
        packet.length > 5 && packet[5] === QOV_PACKET_VIDEO ? ENVELOPE_MEDIA_VIDEO : ENVELOPE_MEDIA_AUDIO,
        packet,
      )),
    );
    // Chunk type byte decides the route: video frames (type < 0x10) go as
    // Video packets (which flush the pending audio batch first, keeping
    // frame ids ordered); audio batches as AudioBatch.
    qov.onChunk = (chunk) => sender.sendChunk(chunk, (chunk[0] ?? 0) >= 0x10);
    this.published = true;

    const announcer = new SpeakingAnnouncer();
    if (this.options.speakingAnnouncer) {
      announcer.feed(false);
      const state = announcer.feed(true);
      if (state === 'on') this.connection.send(Verbs.speaking(true));
    }

    const frameSamples = Math.round((MULTIRATE.sampleRate * this.options.frameMs) / 1000);
    let frames = 0;
    await new Promise<void>((resolve) => {
      this.playResolve = resolve;
      this.pump = setInterval(() => {
        const pcm = source.readFrame();
        if (pcm === null) {
          this.stop();
          return;
        }
        qov.encodeAudio(pcm, Math.round(frames * frameSamples * (1e6 / MULTIRATE.sampleRate)));
        const pixels = video.frameAt(frames);
        if (pixels !== null) {
          const ts = Math.round((frames * 1e6) / video.fps);
          if (frames % 10 === 0) qov.encodeKeyframe(pixels, ts);
          else qov.encodePFrame(pixels, ts);
        }
        sender.flushAudioBatch(); // prompt playback beats batching for a bot
        frames++;
      }, this.options.frameMs);
    });
    source.close();
    if (!this.closed) {
      if (this.options.speakingAnnouncer) this.connection.send(Verbs.speaking(false));
      this.unpublish();
    }
    return frames;
  }

  /** Stops an in-flight play() early (the promise resolves). */
  stop(): void {
    this.stopPump();
    const resolve = this.playResolve;
    this.playResolve = null;
    resolve?.();
  }

  /** Idempotent teardown: unpublish (if published) + BYE + socket close. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.stop(); // resolves an in-flight play() — stopPump() alone would
                 // deadlock a pending await (same trap stop() fixed)
    this.unpublish();
    this.closed = true;
    // connection.close() sends BYE itself — don't duplicate it here.
    await this.connection.close();
  }

  private stopPump(): void {
    if (this.pump !== null) {
      clearInterval(this.pump);
      this.pump = null;
    }
  }

  private unpublish(): void {
    if (!this.published) return;
    this.published = false;
    try {
      this.connection.send(Verbs.unpublish(this.options.sid));
    } catch {
      // socket already closing
    }
  }
}
