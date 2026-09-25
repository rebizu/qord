// @qord/bot QordBot tests (bot-core_20260925): handshake (Phase 1) and
// play/stop/close pump (Phase 2) — fake socket, scripted server lines,
// exact wire-sequence assertions. No live server needed.
import { QordBot } from '../src/index';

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
  send(data: string): void {
    this.sent.push(data.trim());
    const reply = this.replies.shift();
    if (reply) for (const l of reply) this.onmessage?.({ data: l });
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

// Real server behavior: AUTH is answered with OK; IDENT arrives as a
// separate announcement right after (awaitIdent catches it via events).
const BOT_AUTH = [['OK'], ['OK', 'IDENT user=5 name=jingle discrim=1234 role=bot']];
const MEMBER_AUTH = [['OK'], ['OK', 'IDENT user=6 name=notabot discrim=9999 role=member']];

function makeBot(replies: Array<Array<string>>): { socket: FakeSocket; connect: () => Promise<QordBot> } {
  const socket = new FakeSocket();
  socket.replies = replies;
  const connect = () =>
    QordBot.connect({
      url: 'ws://fake/ws',
      token: 'bot_test',
      socketFactory: () => socket as unknown as WebSocket,
    });
  return { socket, connect };
}

async function main(): Promise<number> {
  console.log('QordBot handshake:');

  // --- bot token connects via nameless JOIN + AUTH, resolves role=bot
  {
    const { socket, connect } = makeBot(BOT_AUTH);
    let connectError: string | null = null;
    let identity: { role?: string; name?: string } | null = null;
    let bot: QordBot | null = null;
    try {
      bot = await connect();
      identity = bot.id;
    } catch (e) {
      connectError = e instanceof Error ? e.message : String(e);
    }
    check(connectError === null, `connect() resolves for a bot token (${connectError ?? 'ok'})`);
    check(identity?.role === 'bot' && identity?.name === 'jingle', 'identity role=bot with account name');
    check(socket.sent.join('|') === 'JOIN general|AUTH bot_test',
      `handshake is nameless JOIN then AUTH (got: ${socket.sent.join(' | ')})`);
    await bot?.close();
  }

  // --- non-bot identity is rejected
  {
    const { socket, connect } = makeBot(MEMBER_AUTH);
    let connectError: string | null = null;
    try {
      await connect();
    } catch (e) {
      connectError = e instanceof Error ? e.message : String(e);
    }
    check(connectError !== null && /not a bot/.test(connectError),
      `member identity rejected with a named error (${connectError})`);
    check(!socket.sent.some((l) => l.startsWith('PUBLISH')), 'rejected connection never published');
  }

  // --- anonymous (no IDENT) is rejected
  {
    const { connect } = makeBot([['OK'], ['OK']]);
    let connectError: string | null = null;
    try {
      await connect();
    } catch (e) {
      connectError = e instanceof Error ? e.message : String(e);
    }
    check(connectError !== null && /identity/.test(connectError),
      `anonymous connect rejected (${connectError})`);
  }

  console.log(failures === 0 ? 'BOT HANDSHAKE TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
