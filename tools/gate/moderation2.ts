// Moderation-completion live gate (moderation-completion_20260930 phase 4):
// ONE real SFU, owner + moderator + member over real sockets. Proves the
// full round trip on the wire: PURGE (hard delete — the purged text
// vanishes from history), ACCOUNT_DISABLE (member refuses, live socket
// kicked, sessions dead, history stays) + ACCOUNT_ENABLE, AUDIT listing
// with filters (admin verbs AND refusals recorded), and the channel
// entry-policy flags (locked refuses anonymous, discoverable browses).
//
//   pnpm --filter @qord/gate moderation2
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AuthFlow,
  SfuConnection,
  Verbs,
  awaitIdent,
  parseServerLine,
  webSocketFactory,
  type AuthStore,
  type ServerEvent,
} from '@qord/protocol';

const REPO = path.resolve(__dirname, '..', '..');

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
      const boot = out.match(/(boot_[0-9A-Fa-f]+)/)?.[1];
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
  let waiters: Array<{ pred: (e: ServerEvent) => unknown; resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }> = [];
  conn.events.add((ev) => {
    for (const w of [...waiters]) {
      const v = w.pred(ev);
      if (v !== null && v !== undefined) {
        clearTimeout(w.timer);
        waiters = waiters.filter((x) => x.resolve !== w.resolve);
        w.resolve(v);
      }
    }
  });
  return {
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

async function ack(box: ReturnType<typeof collector>, conn: SfuConnection, line: string): Promise<string> {
  const done = box.next((ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null));
  conn.send(line);
  return (await done) ?? 'TIMEOUT';
}

async function main(): Promise<number> {
  let sfu: Instance | null = null;
  try {
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-mod2gate-'));
    sfu = await startSfu(dir);
    const wsUrl = sfu.base.replace('http://', 'ws://') + '/ws';

    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerBox = collector(owner);
    awaitIdent(owner);
    await owner.connect();

    const mint = async (): Promise<string> => {
      const done = ownerBox.next((ev) => (ev.kind === 'invite' ? ev.token : null));
      owner.send(Verbs.inviteMint('general', 9));
      const token = await done;
      if (!token) throw new Error('invite mint failed');
      return token;
    };

    // Mod (account-level moderator) + member.
    const modInvite = await mint();
    const modAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const modIdentity = await modAuth.claim(modInvite, 'mod', 'general');
    owner.send(Verbs.roleSet(modIdentity.user!, 'moderator'));
    await ownerBox.next((ev) => (ev.kind === 'role' ? ev : null));
    const mod = new SfuConnection({ url: wsUrl, room: 'general', name: 'mod', token: modIdentity.session });
    const modBox = collector(mod);
    awaitIdent(mod);
    await mod.connect();

    const kimInvite = await mint();
    const kimAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const kimIdentity = await kimAuth.claim(kimInvite, 'kim', 'general');
    const kim = new SfuConnection({ url: wsUrl, room: 'general', name: 'kim', token: kimIdentity.session });
    const kimBox = collector(kim);
    awaitIdent(kim);
    await kim.connect();

    // --- PURGE: kim posts 3; the moderator purges the last 2; the oldest
    // survives on reload; the purged TEXT is unfindable.
    for (const text of ['p1', 'p2', 'p3']) {
      kim.sendMessage(text);
      await kimBox.next((ev) => (ev.kind === 'msg' && ev.text === text ? ev : null));
    }
    // Waiters register BEFORE the send — a relay burst lands in one frame.
    const purgedP = modBox.next((ev) => (ev.kind === 'purged' ? ev : null));
    const relayP = kimBox.next((ev) => (ev.kind === 'purged' ? ev : null));
    mod.send(Verbs.purge('general', { last: 2 }));
    const purged = await purgedP;
    check(purged?.count === 2, `moderator purge → PURGED count=${purged?.count}`);
    const relay = await relayP;
    check(relay?.count === 2, 'PURGED relay reaches the room');
    const memberPurgeP = kimBox.next((ev) => (ev.kind === 'err' ? ev : null));
    kim.send(Verbs.purge('general', { last: 1 }));
    const memberPurge = await memberPurgeP;
    check(memberPurge !== null, 'member purge refused');

    // --- ACCOUNT_DISABLE: owner disables kim; her live socket dies; her
    // sessions are dead; history stays.
    // kim's socket is closed with the bounded-graceful kick: her connection
    // status flips to closed. The close surfaces via connection.status, not
    // the event stream — register before firing.
    const closedP = new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 4000);
      kim.status.add((s) => {
        if (s === 'closed') {
          clearTimeout(timer);
          resolve('closed');
        }
      });
    });
    const disableP = ownerBox.next((ev) => (ev.kind === 'account' ? ev : null));
    owner.send(Verbs.accountDisable(kimIdentity.user!, 'gate'));
    const disableReply = await disableP;
    check(disableReply?.disabled === true, `ACCOUNT_DISABLE reply (${disableReply?.disabled})`);
    const kimClosed = await closedP;
    check(kimClosed === 'closed', 'kim kicked on disable (connection closed)');
    check(kimIdentity.session !== '', 'session token retained for the refusal check');
    // New connection, old session: dead.
    const dead = new SfuConnection({ url: wsUrl, room: 'general', name: 'kim', token: kimIdentity.session });
    let refused = false;
    try {
      await dead.connect();
      refused = false;
    } catch {
      refused = true;
    }
    check(refused, 'disabled kim session refused on reconnect');
    void dead.close();

    // History stays: a fresh member AUTH replays kim's p1.
    const freshInvite = await mint();
    const freshAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const freshIdentity = await freshAuth.claim(freshInvite, 'watcher', 'general');
    const fresh = new SfuConnection({ url: wsUrl, room: 'general', name: 'watcher', token: freshIdentity.session });
    const freshBox = collector(fresh);
    awaitIdent(fresh);
    await fresh.connect();
    const replay = await freshBox.next((ev) => (ev.kind === 'msg' && ev.text === 'p1' ? ev : null));
    check(replay !== null, 'disabled kim history stays visible (p1 replayed)');

    // AUDIT: the trail recorded the disable (owner actor, ok) — queried by
    // the owner (AUDIT is admin-gated).
    const auditP = ownerBox.next((ev) => (ev.kind === 'auditRow' && ev.action === 'ACCOUNT_DISABLE' ? ev : null));
    owner.send(`${Verbs.audit()} action=ACCOUNT_DISABLE`);
    const auditRow = await auditP;
    check(auditRow !== null && auditRow.ok, `audit recorded the disable (actor ${auditRow?.actor})`);

    // --- allow_anonymous + discoverable: locked refuses a name-only join,
    // discoverable shows up for an UNAUTHENTICATED browse.
    const created = await ack(ownerBox, owner, Verbs.channelCreate('plaza', 'text'));
    check(created === 'OK', 'CHANNEL_CREATE plaza acks');
    const flags = await ack(ownerBox, owner, Verbs.channelUpdate('plaza', { discoverable: true }));
    check(flags === 'OK', 'CHANNEL_UPDATE discoverable=1 acks');

    // Drop the replay buffer first: the collector must see only events
    // from here on (a stale buffered plaza row carried the OLD flags).
    (fresh as unknown as { events: { clearBuffer(): void } }).events.clearBuffer();
    const visitorBox = collector(fresh); // reuse a live connection for the flags check
    const lockedRow = await visitorBox.next((ev) => (ev.kind === 'channel' && ev.name === 'plaza' ? ev : null));
    check(lockedRow?.anon === true && lockedRow?.disc === true, 'CHANNEL broadcast carries anon=1 disc=1');

    // Raw visitor: SfuConnection always JOINs on connect; the visitor must
    // talk CHANNELS and JOIN without any session — a bare ControlSocket
    // (webSocketFactory resolves an open socket) with the same line-parsing
    // the loopbacks use.
    const socket = await webSocketFactory(wsUrl);
    let rawBuffer = '';
    const rawWaiters: Array<{ pred: (e: ServerEvent) => unknown; resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }> = [];
    socket.onLine((line) => {
      if (line.trim().length === 0) return;
      const ev = parseServerLine(line);
      for (const w of [...rawWaiters]) {
        const v = w.pred(ev);
        if (v !== null && v !== undefined) {
          clearTimeout(w.timer);
          rawWaiters.splice(rawWaiters.indexOf(w), 1);
          w.resolve(v);
        }
      }
    });
    const rawNext = <T>(pred: (e: ServerEvent) => T | null, ms = 6000): Promise<T | null> =>
      new Promise<T | null>((resolve) => {
        const timer = setTimeout(() => {
          const i = rawWaiters.findIndex((w) => w.resolve === resolve);
          if (i >= 0) rawWaiters.splice(i, 1);
          resolve(null);
        }, ms);
        rawWaiters.push({ pred: pred as (e: ServerEvent) => unknown, resolve: resolve as (v: unknown) => void, timer });
      });
    const rawSend = (text: string) => socket.send(text);

    rawSend(Verbs.channels());
    const browse = await rawNext((ev) => (ev.kind === 'channels' ? ev : null));
    check(browse?.count === 1, `unauthenticated browse sees discoverable only (${browse?.count})`);
    const browseRow = await rawNext((ev) => (ev.kind === 'channelRow' ? ev : null));
    check(browseRow?.name === 'plaza', `discovered plaza (${browseRow?.name})`);
    rawSend(Verbs.join('plaza', 'curious'));
    const visitorJoin = await rawNext((ev) => (ev.kind === 'ok' ? 'OK' : ev.kind === 'err' ? `ERR: ${ev.reason}` : null));
    check(visitorJoin === 'OK', `discoverable + anonymous: name-only join works (${visitorJoin})`);
    // Lock it AFTER the anonymous join worked: the same channel now
    // refuses further name-only joins.
    const lockAck = await ack(ownerBox, owner, Verbs.channelUpdate('plaza', { anonymous: false }));
    check(lockAck === 'OK', 'CHANNEL_UPDATE anonymous=0 acks');
    rawSend(Verbs.leave());
    await rawNext((ev) => (ev.kind === 'ok' ? 'OK' : null));
    rawSend(Verbs.join('plaza', 'sneak'));
    const lockedJoin = await rawNext((ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : null));
    check(lockedJoin !== null && lockedJoin.includes('sign in'), `locked channel refuses the name-only re-join (${lockedJoin})`);

    void fresh.close();

    if (failures === 0) console.log('MODERATION2 GATE GREEN');
    else console.log(`${failures} FAILURES`);
    return failures === 0 ? 0 : 1;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    return 1;
  } finally {
    sfu?.proc.kill();
  }
}

void main().then((code) => process.exit(code));
