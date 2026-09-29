// Reactions live gate (reactions_20260929 phase 4): ONE real SFU on a
// fresh database, two claimed members over real sockets. Proves the full
// round trip on the wire: REACT → REACTED aggregate relay (actor's own
// copy included), silent idempotent re-react, UNREACT decrement, reload
// replay of the REACTIONS rows, the ERR matrix (unauthenticated, bot
// voice-only, foreign room, unknown message, wrong emoji) and the MSGDEL
// cascade.
//
//   pnpm --filter @qord/gate reactions
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AuthFlow,
  SfuConnection,
  Verbs,
  awaitIdent,
  webSocketFactory,
  type AuthStore,
  type ServerEvent,
} from '@qord/protocol';

const REPO = path.resolve(__dirname, '..', '..');
const THUMB_UP = '%F0%9F%91%8D';
const UNICORN = '%F0%9F%A6%84'; // 🦄 — not in the palette

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function memoryStore(): AuthStore {
  const map = new Map<string, string>();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

interface Instance {
  proc: ChildProcess;
  base: string;
  boot: string;
}

function startSfu(dir: string): Promise<Instance> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'dotnet',
      ['run', '--project', path.join(REPO, 'server', 'Qord.Sfu'), '--no-build'],
      {
        env: {
          ...process.env,
          // Server provider (storage-providers_20260929): an orchestrator
          // may pin QORD_DB_PROVIDER + QORD_DB (a fresh database) to run the
          // gate against Postgres/MySQL; default stays a per-run SQLite file.
          QORD_DB: process.env.QORD_DB_PROVIDER && process.env.QORD_DB_PROVIDER !== 'sqlite'
            ? process.env.QORD_DB!
            : path.join(dir, 'gate.db'),
          QORD_RECORDINGS: path.join(dir, 'recordings'),
          QORD_CLIPS: path.join(dir, 'clips'),
          QORD_URLS: 'http://127.0.0.1:0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    const timer = setTimeout(() => reject(new Error(`SFU did not print tokens: ${out}`)), 60_000);
    child.stdout!.on('data', (chunk) => {
      out += String(chunk);
      const base = out.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      const boot = out.match(/bootstrap: (boot_[0-9A-Fa-f]+)/)?.[1];
      if (base && boot) {
        clearTimeout(timer);
        resolve({ proc: child, base, boot });
      }
    });
    child.stderr!.on('data', (chunk) => {
      out += String(chunk);
    });
  });
}

function collector(conn: SfuConnection) {
  const all: ServerEvent[] = [];
  let waiters: Array<{ pred: (e: ServerEvent) => unknown; resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }> = [];
  const wake = (ev: ServerEvent): void => {
    all.push(ev);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const mapped = waiters[i]!.pred(ev);
      if (mapped !== null && mapped !== undefined) {
        const w = waiters.splice(i, 1)[0]!;
        clearTimeout(w.timer);
        w.resolve(mapped);
      }
    }
  };
  conn.events.add(wake);
  return {
    all,
    /** Next matching event from NOW; history never satisfies a wait. */
    next<T>(pred: (e: ServerEvent) => T | null, ms = 6000): Promise<T | null> {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w.resolve !== resolve);
          resolve(null);
        }, ms);
        waiters.push({ pred: pred as (e: ServerEvent) => unknown, resolve: resolve as (v: unknown) => void, timer });
      });
    },
  };
}

/** Direct-reply capture: OK or `ERR: reason` (gate expectEvent convention). */
async function ack(box: ReturnType<typeof collector>, conn: SfuConnection, line: string): Promise<string> {
  const done = box.next((ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null));
  conn.send(line);
  return done;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<number> {
  let sfu: Instance | null = null;
  try {
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-reactgate-'));
    sfu = await startSfu(dir);
    const wsUrl = sfu.base.replace('http://', 'ws://') + '/ws';

    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerBox = collector(owner);
    const ownerId = awaitIdent(owner);
    await owner.connect();
    const ownerUser = (await ownerId)!;

    const mint = async (): Promise<string> => {
      const done = ownerBox.next((ev) => (ev.kind === 'invite' ? ev.token : null));
      owner.send(Verbs.inviteMint('general', 9));
      const token = await done;
      if (!token) throw new Error('invite mint failed');
      return token;
    };
    const kimInvite = await mint();

    const kimAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const kimIdentity = await kimAuth.claim(kimInvite, 'kim', 'general');
    const kim = new SfuConnection({ url: wsUrl, room: 'general', name: 'kim', token: kimIdentity.session });
    const kimBox = collector(kim);
    const kimId = awaitIdent(kim);
    await kim.connect();
    const kimUser = (await kimId)!;
    check(kimUser.user !== ownerUser.user, `two claimed accounts (owner=${ownerUser.user} kim=${kimUser.user})`);

    // kim posts; her own relay carries the wire id.
    const posted = kimBox.next((ev) => (ev.kind === 'msg' && ev.text === 'react to me' && ev.id !== undefined ? ev.id : null));
    kim.sendMessage('react to me');
    const msgId = await posted;
    check(msgId !== null, `kim's message carries the wire id (${msgId})`);
    const id = msgId ?? 0;

    // REACT: OK, the actor's own relay copy, then the aggregate on the owner.
    check((await ack(kimBox, kim, Verbs.react('general', id, '👍'))) === 'OK', 'REACT acked OK');
    const own = await kimBox.next((ev) => (ev.kind === 'reacted' ? ev : null));
    check(own !== null && own.msg === id && own.count === 1 && own.user === kimUser.user,
      'the actor receives her own REACTED copy (count=1)');
    const relay = await ownerBox.next((ev) => (ev.kind === 'reacted' ? ev : null));
    check(relay !== null && relay.count === 1 && relay.name === 'kim' && relay.emoji === '👍',
      'the room relay carries the aggregate (count=1 name=kim)');

    // Idempotent re-react: OK, no second broadcast.
    check((await ack(kimBox, kim, Verbs.react('general', id, '👍'))) === 'OK', 're-react is an idempotent OK');
    const silent = await kimBox.next((ev) => (ev.kind === 'reacted' ? 'REACTED' : null), 900);
    check(silent === null, 'no duplicate broadcast on re-react');

    // UNREACT: the count decrements on both sockets. The relay is
    // fire-and-forget and can land BEFORE the direct OK (the announce-note
    // race) — wait on the event, not on the ack ordering.
    const unDone = kimBox.next((ev) => (ev.kind === 'unreacted' ? ev : null));
    kim.send(Verbs.unreact('general', id, '👍'));
    const ownDown = await unDone;
    check(ownDown !== null && ownDown.count === 0, 'the actor sees UNREACTED count=0');
    const relayDown = await ownerBox.next((ev) => (ev.kind === 'unreacted' ? ev : null));
    check(relayDown !== null && relayDown.user === kimUser.user, 'the room relay decrements');
    check((await ack(kimBox, kim, Verbs.react('general', id, '👍'))) === 'OK', 'react again for the replay checks');
    await kimBox.next((ev) => (ev.kind === 'reacted' ? ev : null));

    // Reload: a fresh session replays history with the REACTIONS row.
    const fresh = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const freshBox = collector(fresh);
    const freshId = awaitIdent(fresh);
    await fresh.connect();
    if ((await freshId) === null) throw new Error('fresh AUTH failed');
    let replay: { msg: number; emoji: string; count: number; names: string[] } | null = null;
    for (let i = 0; i < 50 && replay === null; i++) {
      const ev = await freshBox.next<ServerEvent>((e) => (e.kind === 'reactions' || e.kind === 'pubs' ? e : null));
      if (ev === null) break;
      if (ev.kind === 'reactions') replay = ev;
    }
    check(replay !== null && replay.msg === id && replay.emoji === '👍' && replay.count === 1 && replay.names[0] === 'kim',
      `reload replays the aggregate (${replay ? `count=${replay.count} names=${replay.names.join('|')}` : 'none'})`);
    await fresh.close();

    // ERR matrix — every refusal is an ERR, never an abort.
    const expectErr = async (conn: SfuConnection, box: ReturnType<typeof collector>, line: string, want: string, label: string): Promise<void> => {
      const done = box.next((ev) => (ev.kind === 'err' ? ev.reason : null));
      conn.send(line);
      const reason = await done;
      check(reason !== null && reason.includes(want), `${label} (${reason ?? 'no err'})`);
    };
    await expectErr(kim, kimBox, Verbs.react('gaming', id, '👍'), 'no such message', 'foreign-room react refused');
    await expectErr(kim, kimBox, Verbs.react('general', 99999, '👍'), 'no such message', 'unknown-message react refused');
    await expectErr(kim, kimBox, Verbs.react('general', id, '🦄'), 'unsupported emoji', 'off-palette emoji refused');

    // Unauthenticated socket (JOIN, no AUTH): refused. Raw line socket —
    // SfuConnection always AUTHs, so the joined-but-unauthenticated shape
    // needs the factory socket.
    const bareSock = await webSocketFactory(wsUrl);
    const bareLines: string[] = [];
    let bareNotify: (() => void) | null = null;
    bareSock.onLine((line) => {
      bareLines.push(line.trim());
      bareNotify?.();
      bareNotify = null;
    });
    const bareRead = async (timeoutMs = 5000): Promise<string> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (bareLines.length > 0) return bareLines.shift()!;
        if (Date.now() > deadline) return '';
        await new Promise<void>((r) => (bareNotify = r));
      }
    };
    bareSock.send('JOIN general name=bare');
    check((await bareRead()) === 'OK', 'bare JOIN OK');
    bareSock.send(Verbs.react('general', id, '👍'));
    const bareErr = await bareRead();
    check(bareErr.startsWith('ERR reason='), `unauthenticated react refused (${bareErr || 'no reply'})`);
    bareSock.close();

    // Bot: voice-only enforcement (RequireNotBot), never an abort.
    const botDone = ownerBox.next((ev) => (ev.kind === 'bot' ? ev.token : null));
    owner.send(Verbs.botMint('reactbot', 'general'));
    const botToken = await botDone;
    if (!botToken) throw new Error('bot mint failed');
    const bot = new SfuConnection({ url: wsUrl, room: 'general', name: 'reactbot', token: botToken });
    const botBox = collector(bot);
    const botId = awaitIdent(bot);
    await bot.connect();
    check((await botId)?.role === 'bot', 'bot AUTH attaches role=bot');
    await expectErr(bot, botBox, Verbs.react('general', id, '👍'), 'voice', 'bot react refused (voice-only)');

    // MSGDEL cascade: the tombstone refuses further reacts.
    check((await ack(kimBox, kim, Verbs.msgDel(id))) === 'OK', 'author MSGDEL acked');
    await kimBox.next((ev) => (ev.kind === 'msgdel' ? ev : null));
    await expectErr(kim, kimBox, Verbs.react('general', id, '👍'), 'no such message', 'deleted-message react refused');

    for (const c of [owner, kim, bot]) {
      try { await c.close(); } catch { /* best effort */ }
    }
    console.log(failures === 0 ? 'REACTIONS GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    sfu?.proc.kill('SIGKILL');
    await sleep(400);
  }
}

void main().then((code) => {
  process.exit(code);
}).catch((e) => {
  console.error('reactions gate crashed:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
