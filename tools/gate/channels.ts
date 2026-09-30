// Channel lifecycle live gate (channel-lifecycle_20260929 phase 4): ONE
// real SFU on a fresh database, owner + member over real sockets. Proves
// the full round trip on the wire: CHANNELS listing with bootstrap
// defaults, CHANNEL_CREATE + the server-wide CHANNEL broadcast, member
// refusal, RENAME with the live cascade, LEAVE→JOIN switching, ARCHIVE
// (kicks the live member with the archived row FIRST, socket survives)
// and the category ops.
//
//   pnpm --filter @qord/gate channels
//   QORD_DB_PROVIDER=postgres QORD_DB="Host=…;Database=qord_gate" … (fresh db)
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
          // Server provider passthrough (storage-providers_20260929): an
          // orchestrator pins QORD_DB_PROVIDER + QORD_DB (a FRESH database
          // — reused dbs skip the bootstrap print and this gate times out).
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-changate-'));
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
      if (!token) throw new Error('invite mint failed (channel gate on INVITE_MINT?)');
      return token;
    };
    const kimInvite = await mint();

    const kimAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const kimIdentity = await kimAuth.claim(kimInvite, 'kim', 'general');
    const kim = new SfuConnection({ url: wsUrl, room: 'general', name: 'kim', token: kimIdentity.session });
    const kimBox = collector(kim);
    awaitIdent(kim);
    await kim.connect();

    // Listing: bootstrap defaults, member-visible. The header is its own
    // verb (not OK/ERR). Waiters register BEFORE the send — a burst of
    // lines can land in one frame, firing every event before a later
    // registration would run.
    const headerP = kimBox.next((ev) => (ev.kind === 'channels' ? ev : null));
    const row1P = kimBox.next((ev) => (ev.kind === 'channelRow' ? ev : null));
    const row2P = kimBox.next((ev) => (ev.kind === 'channelRow' && ev.chanKind === 'voice' ? ev : null));
    kim.send(Verbs.channels());
    const listedHeader = await headerP;
    check(listedHeader?.count === 2, `CHANNELS header count=2 — got ${listedHeader?.count}`);
    const row1 = await row1P;
    const row2 = await row2P;
    check(row1?.name === 'general' && row1.chanKind === 'text', `general listed (text) — got ${row1?.name}`);
    check(row2?.name === 'Lounge' && row2?.chanKind === 'voice', `Lounge listed (voice) — got ${row2?.name}`);

    // Admin creates; the member sees the server-wide broadcast.
    const catOk = await ack(ownerBox, owner, Verbs.categoryCreate('Work'));
    check(catOk === 'OK', 'CATEGORY_CREATE acks');
    const created = await ack(ownerBox, owner, Verbs.channelCreate('projects', 'text', { topic: 'ship stuff', category: 'Work' }));
    check(created === 'OK', 'CHANNEL_CREATE acks (category by name)');
    const broadcast = await kimBox.next((ev) => (ev.kind === 'channel' ? ev : null));
    check(broadcast?.name === 'projects' && broadcast.topic === 'ship stuff' && broadcast.category === 'Work',
      'CHANNEL broadcast carries the full row');

    // Member refusal.
    const refused = await ack(kimBox, kim, Verbs.channelCreate('sneaky', 'text'));
    check(refused.startsWith('ERR'), `member create refused (${refused})`);

    // Rename: cascade + broadcast under the new name.
    const renamed = await ack(ownerBox, owner, Verbs.channelUpdate('projects', { newName: 'dev' }));
    check(renamed === 'OK', 'CHANNEL_UPDATE rename acks');
    const renamedRow = await kimBox.next((ev) => (ev.kind === 'channel' ? ev : null));
    check(renamedRow?.name === 'dev', 'rename broadcast carries the new name');

    // LEAVE→JOIN switching on one socket.
    const leftAck = await ack(kimBox, kim, Verbs.leave());
    check(leftAck === 'OK', 'LEAVE acks');
    const leftRelay = await kimBox.next((ev) => (ev.kind === 'left' ? ev : null));
    check(leftRelay?.name === 'kim', 'kim sees her own LEFT');
    const joinAck = await ack(kimBox, kim, Verbs.join('dev', 'kim'));
    check(joinAck === 'OK', 'JOIN dev on the same socket (in-place switch)');

    // Archive: the archived row arrives FIRST, then kim's own LEFT; her
    // socket survives; dev vanishes from her listing and refuses JOINs.
    const kimSawRow = kimBox.next((ev) => (ev.kind === 'channel' && ev.name === 'dev' && ev.archived ? ev : null));
    const kimSawLeft = kimBox.next((ev) => (ev.kind === 'left' && ev.name === 'kim' ? ev : null));
    const archived = await ack(ownerBox, owner, Verbs.channelArchive('dev'));
    check(archived === 'OK', 'CHANNEL_ARCHIVE acks');
    const seenRow = await kimSawRow;
    check(seenRow !== null, 'kicked member receives the archived row before leaving');
    await kimSawLeft;
    const joinArchived = await ack(kimBox, kim, Verbs.join('dev', 'kim'));
    check(joinArchived.startsWith('ERR') && joinArchived.includes('archived'), 'archived channel refuses JOIN');

    // Category delete (channels inside would be uncategorized).
    const catDel = await ack(ownerBox, owner, Verbs.categoryDelete('Work'));
    check(catDel === 'OK', 'CATEGORY_DELETE acks');

    if (failures === 0) console.log('CHANNELS GATE GREEN');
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
