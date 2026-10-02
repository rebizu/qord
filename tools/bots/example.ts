/**
 * Example qord bot (bot-api_20260924 + bot-file-playback_20260925 +
 * bot-core_20260925 + mixed-recordings_20260925): a thin CLI over the
 * @qord/bot QordBot API — the bot wiring (nameless join, publish + CONFIG,
 * pump, speaking, EOS unpublish) lives in the library; this file composes
 * AUDIO SOURCES and the gate.
 *
 * Audio sources (the @qord/bot-media PcmSource seam):
 *   synth  — the built-in two-tone chord (default; the dogfood source)
 *   --file — native WAV via WavPcmSource, or MP3 via the OPTIONAL
 *            mpg123-decoder dependency (dynamic import: absent dep ⇒
 *            clean error, never a bundled decoder)
 *   --source <module> — any user-installed decoder package whose default
 *            export is `(file?: string) => PcmSource`
 *
 * Mixed mode (--mixed <wav>, mixed-recordings_20260925): ONE sid carrying
 * generated video frames interleaved with the audio — the agent-verifiable
 * proof that format → recorder → decode all work on a combined stream.
 *
 * Demo mode (streams until Ctrl-C or end of file):
 *   node tools/bots/example.cjs <ws-url> <bot_token> [--file song.wav] [--mixed song.wav]
 * Gate mode (streams 4 s while a second connection subscribes and counts
 * arriving envelopes — the live-gate driver, exit 0 on pass; --mixed counts
 * BOTH envelope kinds on the one sid):
 *   node tools/bots/example.cjs <ws-url> <bot_token> [--file song.wav] [--mixed song.wav] --gate <invite_token>
 *
 * Build: pnpm --filter @qord/bots build
 */
import { SfuConnection, Verbs } from '@qord/protocol';
import { MULTIRATE, computeRms } from '@qord/voice';
import { PcmSource, WavPcmSource, FileByteWindow, LinearResampler, PCM_SOURCE_RATE } from '@qord/bot-media';
import { QordBot } from '@qord/bot';
import * as fs from 'node:fs';

const AUDIO_MEDIA_TYPE = 1;
const BOT_SID = 7;
const STREAM_MS = 4000;
const GATE_MIN_PACKETS = 20;
const MIXED_VIDEO_FPS = 10; // one frame per 100 ms pump tick

/** Generated mixed-mode video: an animated pattern with enough frame-to-
 * frame change that P-frames stay tiny but the stream is visibly moving
 * (moving stripe + per-tick shade). 160×120 — the bot's proven rung. */
function generatedMixedVideo(width = 160, height = 120): {
  width: number;
  height: number;
  fps: number;
  frameAt(tick: number): Uint8ClampedArray | null;
} {
  return {
    width,
    height,
    fps: MIXED_VIDEO_FPS,
    frameAt: (tick) => {
      const px = new Uint8ClampedArray(width * height * 4);
      const shade = (tick * 24) % 256;
      const stripeX = (tick * 8) % width;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          const stripe = Math.abs(x - stripeX) < 12 ? 200 : 0;
          px[i] = Math.min(255, shade + stripe);
          px[i + 1] = shade >> 1;
          px[i + 2] = 255 - shade;
          px[i + 3] = 255;
        }
      }
      return px;
    },
  };
}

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
  private file = '';
  private filePos = 0;
  private fileBytes: Uint8Array = new Uint8Array(0);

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

  /** Feeds the next file chunk to the decoder, downmixing + resampling. */
  private pump(): void {
    if (this.fileBytes.length === 0) {
      // (Re)load a sliding chunk of the file — never hold more than 64 KiB
      // of MP3 payload at once.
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

/** Gate instrumentation wrapper: counts pulls + first-frame loudness. */
class ProbeSource implements PcmSource {
  readonly frames: number;
  pulled = 0;
  firstFrameRms = 0;
  private probed = false;
  constructor(private readonly inner: PcmSource) {
    this.frames = inner.frames;
  }
  readFrame(): Float32Array | null {
    const f = this.inner.readFrame();
    if (f !== null) {
      this.pulled++;
      if (!this.probed && f.length > 0) {
        this.probed = true;
        this.firstFrameRms = computeRms(f);
      }
    }
    return f;
  }
  close(): void {
    this.inner.close();
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const url = argv[0] ?? 'ws://127.0.0.1:8080/ws';
  const botToken = argv[1] ?? '';
  const opts: { file?: string; sourceModule?: string; mixed?: string; room?: string } = {};
  let gateMode = false;
  let inviteToken = '';
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--gate') [gateMode, inviteToken] = [true, argv[++i] ?? ''];
    else if (argv[i] === '--file') opts.file = argv[++i];
    else if (argv[i] === '--source') opts.sourceModule = argv[++i];
    else if (argv[i] === '--room') opts.room = argv[++i];
    else if (argv[i] === '--mixed') {
      // `--mixed <wav>` names the audio file; bare `--mixed` uses the synth.
      opts.mixed = argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : '';
    }
  }
  if (!botToken.startsWith('bot_')) {
    console.error('usage: example.cjs <ws-url> <bot_token> [--file song.wav] [--source <module>] [--room <r>] [--mixed [song.wav]] [--gate <invite_token>]');
    return 2;
  }
  const sourceLabel = opts.sourceModule ? `module ${opts.sourceModule}`
    : opts.mixed !== undefined ? `mixed (${opts.mixed || 'synth'} + generated video)`
    : opts.file ?? 'synth';
  console.log(`qord example bot → ${url} room=${opts.room ?? 'general'} (source: ${sourceLabel})`);

  const bot = await QordBot.connect({ url, token: botToken, sid: BOT_SID, room: opts.room });
  check(bot.id.role === 'bot', `bot AUTH attaches the bot identity (${bot.id.name}#${bot.id.discrim} role=bot)`);

  // Mixed mode's audio rides the same source seam: the --mixed path IS the
  // audio file (WAV/MP3/decoder module all still work).
  const source = new ProbeSource(await createSource({ ...opts, file: opts.file ?? (opts.mixed || undefined) }));

  if (opts.mixed !== undefined) {
    // Mixed mode: ONE sid carrying generated video frames interleaved with
    // the audio (bots are voice-only, so the sid stays an audio publish —
    // the SFU routes and records by sid without opening packets).
    const video = generatedMixedVideo();
    if (!gateMode) {
      const frames = await bot.playMixed(source, video);
      console.log(`mixed stream ended after ${frames} frames — unpublished`);
      await bot.close();
      return 0;
    }
    // Mixed gate: count BOTH envelope kinds on the one sid — the packet
    // kind byte sits at offset 7 of the [sid][mediaType][QOVP] envelope
    // (0 video, 1 audio, 3 audio batch).
    const playing = bot.playMixed(source, video);
    const listener = new SfuConnection({ url, room: 'general', name: 'gate-listener', token: inviteToken });
    await listener.connect();
    let videoPackets = 0;
    let audioPackets = 0;
    listener.media.add((data) => {
      const u8 = new Uint8Array(data);
      if (u8[0] !== BOT_SID) return;
      if (u8[7] === 0x00) videoPackets++;
      else if (u8[7] === AUDIO_MEDIA_TYPE || u8[7] === 0x03) audioPackets++;
    });
    listener.send(Verbs.subscribe(BOT_SID, 'auto'));
    await new Promise((r) => setTimeout(r, STREAM_MS));
    check(videoPackets >= GATE_MIN_PACKETS / 2,
      `listener received ${videoPackets} video envelopes from sid ${BOT_SID}`);
    check(audioPackets >= GATE_MIN_PACKETS / 2,
      `listener received ${audioPackets} audio envelopes from sid ${BOT_SID}`);
    check(source.pulled >= STREAM_MS / 100 - 2,
      `bot framed ${source.pulled} QOA frames from the ${sourceLabel} source`);
    check(source.firstFrameRms > 0.004, `source audio is audible (first-frame rms ${source.firstFrameRms.toFixed(3)})`);
    bot.stop();
    await playing;
    await listener.close();
    await bot.close();
    console.log(failures === 0 ? 'BOT MIXED GATE GREEN' : `${failures} FAILURES`);
    return failures;
  }

  if (!gateMode) {
    const frames = await bot.play(source);
    console.log(`source ended after ${frames} frames — unpublished`);
    await bot.close();
    return 0;
  }

  // Gate mode: a second (invite) connection subscribes to the bot's sid and
  // counts arriving audio envelopes — proves the SFU media path end to end.
  // play() sends PUBLISH + CONFIG synchronously before its first await, so
  // the listener can attach right after — SUBSCRIBE needs the sid live.
  const playing = bot.play(source);
  const listener = new SfuConnection({ url, room: 'general', name: 'gate-listener', token: inviteToken });
  await listener.connect();
  const packets: ArrayBuffer[] = [];
  listener.media.add((data) => {
    const u8 = new Uint8Array(data);
    if (u8[0] === BOT_SID && u8[1] === AUDIO_MEDIA_TYPE) packets.push(data);
  });
  listener.send(Verbs.subscribe(BOT_SID, 'auto'));
  await new Promise((r) => setTimeout(r, STREAM_MS));
  const expectedPackets = source.frames < 0 ? GATE_MIN_PACKETS : Math.min(GATE_MIN_PACKETS, source.frames);
  check(packets.length >= expectedPackets,
    `listener received ${packets.length} audio envelopes from sid ${BOT_SID} (≥ ${expectedPackets})`);
  check(source.pulled >= Math.min(STREAM_MS / 100 - 2, source.frames < 0 ? Infinity : source.frames),
    `bot framed ${source.pulled} QOA frames from the ${sourceLabel} source`);
  check(source.firstFrameRms > 0.004, `source audio is audible (first-frame rms ${source.firstFrameRms.toFixed(3)})`);
  bot.stop();
  await playing;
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
