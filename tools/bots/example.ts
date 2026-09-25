/**
 * Example qord bot (bot-api_20260924 + bot-file-playback_20260925): admin
 * mints a bot account (BOT_MINT or POST /bots); this script takes the
 * one-time `bot_` token and streams REAL audio through the QOV machinery:
 *
 *   PcmSource (16 kHz mono pull-frames) → QovEncoder.encodeAudio (QOA) →
 *   QovStreamSender audio batching → [u8 sid][u8 audio][QOVP] envelopes → /ws
 *
 * Audio sources (the @qord/bot-media PcmSource seam):
 *   synth  — the built-in two-tone chord (default; the dogfood source)
 *   --file — native WAV via WavPcmSource (all bit depths, downmix + resample),
 *            or MP3 via the OPTIONAL mpg123-decoder dependency (dynamic
 *            import: absent dep ⇒ clean error, never a bundled decoder)
 *   --source <module> — any user-installed decoder package whose default
 *            export is `(file?: string) => PcmSource`
 *
 * Bots are voice-only: one live audio sid, no chat/video/search/recording.
 * The browser renders the bot as `name [bot]` (JOINED carries bot=1) and
 * decodes the QOA chunks with the pure-TS QoaDecoder (receiver.ts).
 *
 * Demo mode (streams until Ctrl-C or end of file):
 *   node tools/bots/example.cjs <ws-url> <bot_token> [--file song.wav]
 * Gate mode (streams 4 s while a second connection subscribes and counts
 * arriving audio envelopes — the live-gate driver, exit 0 on pass):
 *   node tools/bots/example.cjs <ws-url> <bot_token> [--file song.wav] --gate <invite_token>
 *
 * Build: esbuild tools/bots/example.ts --bundle --platform=node \
 *          --format=cjs --outfile=tools/bots/example.cjs --log-level=warning
 */
import { SfuConnection, Verbs, awaitIdent, writeMediaEnvelope } from '@qord/protocol';
import { MULTIRATE, computeRms, SpeakingAnnouncer } from '@qord/voice';
import { QovEncoder, QovStreamSender } from '@qord/qov';
import { PcmSource, WavPcmSource, FileByteWindow, LinearResampler, PCM_SOURCE_RATE } from '@qord/bot-media';
import * as fs from 'node:fs';

const AUDIO_MEDIA_TYPE = 1;
const BOT_SID = 7;
const STREAM_MS = 4000;
/** 100 ms of audio per QOA frame (QOA frames are self-describing). */
const FRAME_MS = 100;
const GATE_MIN_PACKETS = 20;

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Two-tone chord (440 + 660 Hz) — unmistakably a bot; the dogfood source. */
class SynthSource implements PcmSource {
  readonly frames = -1;
  private phase = 0;
  readFrame(): Float32Array | null {
    const data = new Float32Array(PCM_SOURCE_RATE / 10);
    for (let i = 0; i < data.length; i++) {
      const t = (this.phase + i) / MULTIRATE.sampleRate;
      data[i] = 0.12 * Math.sin(2 * Math.PI * 440 * t) + 0.08 * Math.sin(2 * Math.PI * 660 * t);
    }
    this.phase += data.length;
    return data;
  }
  close(): void {}
}

/** MP3 via the OPTIONAL mpg123-decoder package. The import target is built
 * through a variable so neither tsc nor esbuild hard-wires the dependency —
 * it is resolved from the caller's node_modules at runtime, and a missing
 * install produces a clean error naming the fix. */
class Mp3FileSource implements PcmSource {
  readonly frames = -1;
  private resampler: LinearResampler | null = null;
  private emit: number[] = [];
  private decoder: {
    decode(bytes: Uint8Array): { channelData: Float32Array[]; samplesDecoded: number; sampleRate: number };
    free(): void;
  } | null = null;
  private eof = false;

  private constructor() {}

  static async open(path: string): Promise<Mp3FileSource> {
    const modName = 'mpg123-decoder';
    let mod: Record<string, unknown>;
    try {
      mod = (await import(modName)) as Record<string, unknown>;
    } catch {
      throw new Error(
        `MP3 playback needs the optional decoder: run 'pnpm add mpg123-decoder' in tools/bots (or use a .wav file). ` +
          `Third-party decoders implement the @qord/bot-media PcmSource contract.`,
      );
    }
    const src = new Mp3FileSource();
    const MPEGDecoder = mod.MPEGDecoder as new () => {
      ready: Promise<void>;
      decode(bytes: Uint8Array): { channelData: Float32Array[]; samplesDecoded: number; sampleRate: number };
      free(): void;
    };
    const decoder = new MPEGDecoder();
    await decoder.ready;
    src.decoder = decoder;
    src.file = path;
    return src;
  }

  private file = '';
  private filePos = 0;
  private fileBytes: Uint8Array = new Uint8Array(0);

  /** Feeds the next file chunk to the decoder, downmixing + resampling. */
  private pump(): void {
    if (this.fileBytes.length === 0) {
      // (Re)load a sliding chunk of the file — bots are small-scale, but
      // never hold more than 64 KiB of MP3 payload at once.
      const size = fs.statSync(this.file).size;
      if (this.filePos >= size) {
        this.eof = true;
        return;
      }
      const len = Math.min(65536, size - this.filePos);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(this.file, 'r');
      fs.readSync(fd, buf, 0, len, this.filePos);
      fs.closeSync(fd);
      this.filePos += len;
      this.fileBytes = buf;
    }
    const res = this.decoder!.decode(this.fileBytes);
    this.fileBytes = new Uint8Array(0);
    if (res.samplesDecoded === 0) {
      this.eof = true;
      return;
    }
    const ch = res.channelData.length;
    const mono = new Float32Array(res.samplesDecoded);
    for (let i = 0; i < res.samplesDecoded; i++) {
      let acc = 0;
      for (let c = 0; c < ch; c++) acc += res.channelData[c]![i]!;
      mono[i] = acc / ch;
    }
    if (!this.resampler) this.resampler = new LinearResampler(res.sampleRate, PCM_SOURCE_RATE);
    this.resampler.push(mono, (s) => this.emit.push(s));
  }

  readFrame(): Float32Array | null {
    while (this.emit.length < PCM_SOURCE_RATE / 10 && !this.eof) this.pump();
    if (this.emit.length === 0) {
      if (this.resampler && !this.eof) return null;
      // end of stream: flush what the resampler held back
      if (this.resampler) {
        this.resampler.flush((s) => this.emit.push(s));
        this.resampler = null;
      }
      if (this.emit.length === 0) {
        this.decoder?.free();
        this.decoder = null;
        return null;
      }
    }
    const out = new Float32Array(Math.min(PCM_SOURCE_RATE / 10, this.emit.length));
    for (let i = 0; i < out.length; i++) out[i] = this.emit.shift()!;
    return out;
  }

  close(): void {
    this.decoder?.free();
    this.decoder = null;
    this.emit = [];
  }
}

async function createSource(opts: { file?: string; sourceModule?: string }): Promise<PcmSource> {
  if (opts.sourceModule) {
    const modName = opts.sourceModule;
    let imported: Record<string, unknown>;
    try {
      imported = (await import(modName)) as Record<string, unknown>;
    } catch {
      throw new Error(
        `cannot load decoder module '${modName}' — install it first (npm/pnpm install ${modName}); ` +
          `it must default-export (file?: string) => PcmSource`,
      );
    }
    // CJS/ESM interop: the factory may sit at .default (ESM), be the exports
    // themselves (CJS module.exports = fn), or wrap one more level deep
    // (CJS module.exports = { default: fn }).
    const outer = imported.default ?? imported;
    const factory =
      typeof outer === 'function' ? outer : (outer as { default?: unknown } | null)?.default;
    if (typeof factory !== 'function') {
      throw new Error(`${modName} must default-export (file?: string) => PcmSource`);
    }
    return (factory as (file?: string) => PcmSource)(opts.file);
  }
  if (opts.file) {
    if (opts.file.toLowerCase().endsWith('.mp3')) return Mp3FileSource.open(opts.file);
    return new WavPcmSource(new FileByteWindow(opts.file));
  }
  return new SynthSource();
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const url = argv[0] ?? 'ws://127.0.0.1:8080/ws';
  const botToken = argv[1] ?? '';
  const opts: { file?: string; sourceModule?: string } = {};
  let gateMode = false;
  let inviteToken = '';
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--gate') [gateMode, inviteToken] = [true, argv[++i] ?? ''];
    else if (argv[i] === '--file') opts.file = argv[++i];
    else if (argv[i] === '--source') opts.sourceModule = argv[++i];
  }
  if (!botToken.startsWith('bot_')) {
    console.error('usage: example.cjs <ws-url> <bot_token> [--file song.wav] [--source <module>] [--gate <invite_token>]');
    return 2;
  }
  const source = await createSource(opts);
  const sourceLabel = opts.sourceModule ? `module ${opts.sourceModule}` : opts.file ?? 'synth';
  console.log(`qord example bot → ${url} (source: ${sourceLabel})`);

  // The bot JOINs nameless: pre-AUTH sessions are anonymous, so the AUTH
  // correction announces `JOINED name=… bot=1` (the OIDC-resume pattern).
  // Joining WITH the name would suppress the correction and rooms would
  // never learn the bot flag.
  const bot = new SfuConnection({ url, room: 'general', name: '', token: botToken });
  const ident = awaitIdent(bot);
  await bot.connect();
  const identity = await ident;
  check(identity?.role === 'bot',
    `bot AUTH attaches the bot identity (${identity ? `${identity.name}#${identity.discrim} role=${identity.role}` : 'no IDENT'})`);

  // Voice-only publish: exactly one audio sid, no CONFIG header needed —
  // AUDIO chunks are self-describing (spec §5.3).
  bot.send(Verbs.publish(BOT_SID, 'audio'));

  // Same encoder shape as the browser voice sender (sender.ts), QOA audio
  // instead of WebCodecs opus: channels=1, rate=16 kHz.
  const qov = new QovEncoder(160, 120, 30, 1, 0, 0x10, false, undefined, undefined, 1, MULTIRATE.sampleRate, false, false);
  // CONFIG announcement (clip-editor_20260924): the file header is what
  // makes the audio sid recordable — the recorder refuses headerless sids.
  qov.writeHeader();
  bot.send(Verbs.config(BOT_SID, Buffer.from(qov.headerBytes()).toString('base64')));
  const sender = new QovStreamSender((packet) => bot.sendMedia(writeMediaEnvelope(BOT_SID, AUDIO_MEDIA_TYPE, packet)));
  qov.onChunk = (chunk) => sender.sendChunk(chunk, true);

  const announcer = new SpeakingAnnouncer();
  announcer.feed(false);
  const speakingOn = announcer.feed(true);
  if (speakingOn === 'on') bot.send(Verbs.speaking(true));

  const frameSamples = Math.round((MULTIRATE.sampleRate * FRAME_MS) / 1000);
  let framesSent = 0;
  let firstFrameRms = 0;
  let sourceDone = false;
  const timer = setInterval(() => {
    if (sourceDone) return;
    const pcm = source.readFrame();
    if (pcm === null) {
      sourceDone = true;
      if (!gateMode) {
        console.log('source ended — unpublishing');
        bot.send(Verbs.speaking(false));
        bot.send(Verbs.unpublish(BOT_SID));
        clearInterval(timer);
        source.close();
        process.exit(0);
      }
      return;
    }
    if (framesSent === 0) firstFrameRms = computeRms(pcm);
    qov.encodeAudio(pcm, Math.round(framesSent * frameSamples * (1e6 / MULTIRATE.sampleRate)));
    sender.flushAudioBatch(); // prompt playback beats batching for a bot
    framesSent++;
  }, FRAME_MS);

  if (!gateMode) {
    console.log('streaming… Ctrl-C to stop');
    await new Promise(() => {}); // demo mode runs until killed or source ends
  }

  // Gate mode: a second (invite) connection subscribes to the bot's sid and
  // counts arriving audio envelopes — proves the SFU media path end to end.
  const listener = new SfuConnection({ url, room: 'general', name: 'gate-listener', token: inviteToken });
  await listener.connect();
  const packets: ArrayBuffer[] = [];
  listener.media.add((data) => {
    const u8 = new Uint8Array(data);
    if (u8[0] === BOT_SID && u8[1] === AUDIO_MEDIA_TYPE) packets.push(data);
  });
  listener.send(Verbs.subscribe(BOT_SID, 'auto'));
  await new Promise((r) => setTimeout(r, STREAM_MS));
  clearInterval(timer);
  const expectedPackets = source.frames < 0 ? GATE_MIN_PACKETS : Math.min(GATE_MIN_PACKETS, source.frames);
  check(packets.length >= expectedPackets,
    `listener received ${packets.length} audio envelopes from sid ${BOT_SID} (≥ ${expectedPackets})`);
  check(framesSent >= Math.min(STREAM_MS / FRAME_MS - 2, source.frames < 0 ? Infinity : source.frames),
    `bot framed ${framesSent} QOA frames from the ${sourceLabel} source`);
  check(firstFrameRms > 0.004, `source audio is audible (first-frame rms ${firstFrameRms.toFixed(3)})`);

  bot.send(Verbs.speaking(false));
  clearInterval(timer);
  source.close();
  await listener.close();
  await bot.close();

  console.log(failures === 0 ? 'BOT GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('bot failed:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
