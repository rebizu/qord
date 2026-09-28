// @qord/bot playMixed tests (mixed-recordings_20260925 phase 2): ONE sid
// (published as audio — bots are voice-only) carrying interleaved video
// frames + QOA audio, honest CONFIG header, honest per-packet media bytes,
// EOS unpublish. Fast timers (1 ms), fake socket (pump.test precedent).
import { QovEncoder } from '@qord/qov';
import { QordBot, type QordBotOptions } from '../src/index';
import type { PcmSource } from '@qord/bot-media';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const VIDEO_PACKET = 0x00;
const AUDIO_PACKET = 0x01;
const AUDIO_BATCH_PACKET = 0x03;

class FakeSocket {
  sent: string[] = [];
  binary: Uint8Array[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  binaryType = '';
  readyState = 1;
  private openHandler: (() => void) | null = null;
  set onopen(fn: (() => void) | null) {
    this.openHandler = fn;
    if (fn) queueMicrotask(() => fn());
  }
  get onopen(): (() => void) | null {
    return this.openHandler;
  }
  replies: Array<Array<string>> = [];
  send(data: string | ArrayBuffer | Uint8Array): void {
    if (typeof data !== 'string') {
      this.binary.push(new Uint8Array(data as ArrayBuffer));
      return;
    }
    this.sent.push(data.trim());
    const reply = this.replies.shift();
    if (reply) for (const l of reply) this.onmessage?.({ data: l });
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

class ScriptedSource implements PcmSource {
  readonly frames: number;
  private pulled = 0;
  constructor(private readonly count: number) {
    this.frames = count;
  }
  readFrame(): Float32Array | null {
    if (this.pulled >= this.count) return null;
    this.pulled++;
    return new Float32Array(1600).fill(0.2);
  }
  close(): void {}
}

/** Solid-color frames — the mixed video source the tests drive. */
function colorFrames(width = 160, height = 120): {
  width: number;
  height: number;
  fps: number;
  frameAt(tick: number): Uint8ClampedArray | null;
} {
  return {
    width,
    height,
    fps: 10,
    frameAt: (tick) => {
      const px = new Uint8ClampedArray(width * height * 4);
      const shade = (tick * 40) % 256;
      for (let i = 0; i < px.length; i += 4) {
        px[i] = shade;
        px[i + 3] = 255;
      }
      return px;
    },
  };
}

async function connectedBot(extra: Partial<QordBotOptions> = {}): Promise<{ bot: QordBot; socket: FakeSocket }> {
  const socket = new FakeSocket();
  socket.replies = [['OK'], ['OK', 'IDENT user=5 name=jingle discrim=1234 role=bot']];
  const bot = await QordBot.connect({
    url: 'ws://fake/ws',
    token: 'bot_test',
    frameMs: 1,
    socketFactory: () => socket as unknown as WebSocket,
    ...extra,
  });
  return { bot, socket };
}

function packetKind(packet: Uint8Array): number {
  return packet[7] ?? -1; // [u8 sid][u8 mediaType][QOVP magic×4][packetType]
}

async function main(): Promise<number> {
  console.log('QordBot playMixed:');

  // --- wire order: PUBLISH audio → CONFIG → envelopes → UNPUBLISH at EOS
  {
    const { bot, socket } = await connectedBot();
    const frames = await bot.playMixed(new ScriptedSource(5), colorFrames());
    check(socket.sent[2] === 'PUBLISH 7 audio',
      `one audio publish — bots are voice-only (got: ${socket.sent[2]})`);
    check(socket.sent[3]!.startsWith('CONFIG sid=7 data='), 'CONFIG announces the recordable header');
    check(socket.sent[socket.sent.length - 1] === 'UNPUBLISH 7', 'EOS ends with UNPUBLISH');
    check(frames === 5, `pump reports ${frames} frames`);
    await bot.close();
  }

  // --- honest CONFIG: header equals a same-parameter encoder's bytes
  {
    const { bot, socket } = await connectedBot();
    await bot.playMixed(new ScriptedSource(2), colorFrames());
    const configLine = socket.sent.find((l) => l.startsWith('CONFIG sid=7 data='))!;
    const sentHeader = Buffer.from(configLine.slice('CONFIG sid=7 data='.length), 'base64');
    const ref = new QovEncoder(160, 120, 10, 1, 0x04 | 0x10, 0x10, true, 50, undefined, 1, 16_000, false, false);
    ref.writeHeader();
    check(Buffer.compare(sentHeader, Buffer.from(ref.headerBytes() as Uint8Array)) === 0,
      'CONFIG header is the honest mixed header (dims + mono 16 kHz)');
    await bot.close();
  }

  // --- BOTH envelope kinds flow on the one sid
  {
    const { bot, socket } = await connectedBot();
    await bot.playMixed(new ScriptedSource(5), colorFrames());
    const kinds = socket.binary.map(packetKind);
    const video = kinds.filter((k) => k === VIDEO_PACKET).length;
    const audio = kinds.filter((k) => k === AUDIO_PACKET || k === AUDIO_BATCH_PACKET).length;
    check(video >= 5, `video packets flowed (${video})`);
    check(audio >= 5, `audio packets flowed (${audio})`);
    check(socket.binary.every((p) => p[0] === 7), 'every envelope rides sid 7');
    // Honest media bytes per the browser convention: video 0, audio 1.
    check(socket.binary.every((p) => packetKind(p) === VIDEO_PACKET ? p[1] === 0 : p[1] === 1),
      'mediaType byte matches the packet kind');
    await bot.close();
  }

  // --- video source may skip ticks (null ⇒ no video packet that tick)
  {
    const { bot, socket } = await connectedBot();
    const sparse = colorFrames();
    const original = sparse.frameAt;
    sparse.frameAt = (tick) => (tick % 2 === 0 ? original(tick) : null);
    await bot.playMixed(new ScriptedSource(4), sparse);
    // 2 encoded frames (ticks 0 and 2) + 1 SYNC marker (the tick-0 keyframe
    // emits one; sync rides as a video-kind packet) = 3.
    const video = socket.binary.filter((p) => packetKind(p) === VIDEO_PACKET).length;
    check(video === 3, `skipped ticks send no video packets (${video} = 2 frames + 1 sync)`);
    const audio = socket.binary.filter((p) => packetKind(p) !== VIDEO_PACKET).length;
    check(audio >= 4, `audio continues through skipped video ticks (${audio})`);
    await bot.close();
  }

  // --- stop() mid-mix unpublishes and resolves
  {
    const { bot, socket } = await connectedBot();
    const playing = bot.playMixed(new ScriptedSource(10_000), colorFrames());
    setTimeout(() => bot.stop(), 30);
    await playing;
    check(socket.sent.includes('UNPUBLISH 7'), 'stop() path unpublishes the mixed sid');
    await bot.close();
  }

  console.log(failures === 0 ? 'BOT MIXED TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
