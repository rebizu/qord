// @qord/bot pump tests (bot-core_20260925 phase 2): play() wire order,
// timer-driven pulls from a scripted PcmSource, SPEAKING on/off, EOS
// unpublish, stop() early-exit, close() idempotence. Fast timers (1 ms).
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

class FakeSocket {
  sent: string[] = [];
  binaryCount = 0;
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
      this.binaryCount++;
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

/** Scripted source: `count` audible frames then EOS. */
class ScriptedSource implements PcmSource {
  readonly frames: number;
  private pulled = 0;
  closeCalled = false;
  constructor(private readonly count: number) {
    this.frames = count;
  }
  readFrame(): Float32Array | null {
    if (this.pulled >= this.count) return null;
    this.pulled++;
    return new Float32Array(1600).fill(0.2);
  }
  close(): void {
    this.closeCalled = true;
  }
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

async function main(): Promise<number> {
  console.log('QordBot pump:');

  // --- play(): PUBLISH → CONFIG → SPEAKING on → envelopes → SPEAKING off → UNPUBLISH at EOS
  {
    const { bot, socket } = await connectedBot();
    const src = new ScriptedSource(5);
    await bot.play(src);
    check(socket.sent[2] === 'PUBLISH 7 audio', `PUBLISH precedes everything (got: ${socket.sent[2]})`);
    check(socket.sent[3]!.startsWith('CONFIG sid=7 data='), 'CONFIG announces the recordable header');
    check(socket.sent[4] === 'SPEAKING state=on', 'speaking relayed on at start');
    check(socket.sent.includes('SPEAKING state=off'), 'speaking relayed off at end');
    check(socket.sent[socket.sent.length - 1] === 'UNPUBLISH 7', 'EOS ends with UNPUBLISH');
    check(socket.binaryCount > 0, `audio envelopes flowed (${socket.binaryCount})`);
    check(src.closeCalled, 'source closed by the pump');
    await bot.close();
  }

  // --- stop() resolves play() early and still unpublishes
  {
    const { bot, socket } = await connectedBot();
    const src = new ScriptedSource(10_000); // effectively endless
    const playing = bot.play(src);
    setTimeout(() => bot.stop(), 30);
    await playing;
    check(socket.sent.includes('UNPUBLISH 7'), 'stop() path unpublishes');
    await bot.close();
  }

  // --- close() is idempotent; play() after close rejected
  {
    const { bot, socket } = await connectedBot();
    console.log('   [debug] sent after connect:', JSON.stringify(socket.sent));
    await bot.close();
    const afterFirst = socket.sent.filter((l) => l === 'BYE').length;
    await bot.close();
    const afterSecond = socket.sent.filter((l) => l === 'BYE').length;
    check(afterFirst === 1 && afterSecond === 1, 'close() sends BYE exactly once');
    let playError: string | null = null;
    try {
      await bot.play(new ScriptedSource(1));
    } catch (e) {
      playError = e instanceof Error ? e.message : String(e);
    }
    check(playError !== null && /closed/.test(playError), `play() after close rejected (${playError})`);
  }

  // --- close() during active play() resolves the play promise (review fix)
  {
    const { bot, socket } = await connectedBot();
    const playing = bot.play(new ScriptedSource(1_000_000));
    await new Promise((r) => setTimeout(r, 30));
    await bot.close(); // must not deadlock the pending play()
    await playing;
    check(socket.sent.includes('UNPUBLISH 7'), 'close-during-play unpublishes and resolves');
  }

  // --- speakingAnnouncer: false emits no SPEAKING lines
  {
    const { bot, socket } = await connectedBot({ speakingAnnouncer: false });
    await bot.play(new ScriptedSource(2));
    check(!socket.sent.some((l) => l.startsWith('SPEAKING')), 'speaking announcer can be disabled');
    await bot.close();
  }

  console.log(failures === 0 ? 'BOT PUMP TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
