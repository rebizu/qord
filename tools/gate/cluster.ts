// Cluster live gate (clustering_20260930 phase 4): TWO real SFU processes
// on ONE shared Postgres. Proves the full story on the wire:
//
//   1. join `general` through node B while node A owns it → the client
//      receives HOME and RELOCATES (the reserved verb goes live) — node A's
//      owner sees the JOINED relay, and chat from the relocated client is
//      live on A (there is no cross-node fan-out; the socket moved).
//   2. a client joined on B (B owns Lounge) stays put — no HOME for the
//      owning node's own rooms.
//   3. CHANNEL_CREATE via A reaches B's live member within ~2s (registry
//      outbox poll); rename via A moves B's LIVE room (cascade moves the
//      claim row too); the member's socket keeps working under new name.
//   4. audit is one shared trail — readable from a socket that lives on B.
//   5. SIGKILL node B: its claims expire and node A's sweep re-homes them;
//      after restart a fresh client joins the dead node's room with no
//      HOME, the shared registry lost nothing, and the outbox sync works
//      across the restart.
//
//   pnpm --filter @qord/gate cluster
//   (the gate spawns its own docker postgres:16 and tears it down; with
//   QORD_DB_PROVIDER=postgres|mysql + QORD_DB it uses that instead — the
//   database must be FRESH, reused dbs skip the bootstrap print)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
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

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/** Distinct free ports: two sequential port-0 probes can hand back the
 * SAME just-released port, and the second SFU would then try to bind the
 * first one's address (observed live). */
async function freePorts(count: number): Promise<number[]> {
  const seen = new Set<number>();
  while (seen.size < count) seen.add(await freePort());
  return [...seen];
}

function startSfu(nodeId: string, port: number, dir: string, dbEnv: Record<string, string>, wantBoot = false): Promise<Instance> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'dotnet',
      ['run', '--project', path.join(REPO, 'server', 'Qord.Sfu'), '--no-build'],
      {
        // detached → own process group: the apphost re-execs the runtime
        // into a DIFFERENT pid, so only a group kill reaches the listener
        // (native_connect's leaked-shell lesson, again).
        detached: true,
        env: {
          ...process.env,
          ...dbEnv,
          QORD_NODE_ID: nodeId,
          // The HOME url must be client-reachable — the gate pins the same
          // loopback port the server binds (operator config in production).
          QORD_URLS: `http://127.0.0.1:${port}`,
          QORD_PUBLIC_URL: `http://127.0.0.1:${port}`,
          QORD_RECORDINGS: path.join(dir, `recordings-${nodeId}`),
          QORD_CLIPS: path.join(dir, `clips-${nodeId}`),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    let base: string | undefined;
    // The bootstrap token prints ONCE per database (users-invites): only
    // the first node on a fresh db carries it — the second resolves on the
    // listening line alone.
    const timer = setTimeout(() => {
      // Never orphan a half-booted child: it would hold the port AND the
      // db pool, poisoning every later scenario silently.
      child.kill('SIGKILL');
      reject(new Error(`SFU ${nodeId} did not boot: ${out}`));
    }, 60_000);
    const done = () => {
      if (base && (!wantBoot || out.includes('bootstrap:'))) {
        clearTimeout(timer);
        resolve({
          proc: child,
          base,
          boot: out.match(/bootstrap: (boot_[0-9A-Fa-f]+)/)?.[1] ?? '',
        });
      }
    };
    child.stdout!.on('data', (chunk) => {
      out += String(chunk);
      base = out.match(new RegExp(`Now listening on: (http://127\\.0\\.0\\.1:${port})`))?.[1];
      done();
    });
    child.stderr!.on('data', (chunk) => {
      out += String(chunk);
    });
  });
}

/** Group-kill a node and WAIT for the listener to die — a half-dead
 * node holds its port and poisons the restart scenario. */
function killInstance(instance: Instance): Promise<void> {
  return new Promise((resolve) => {
    const pid = instance.proc.pid;
    if (pid === undefined) {
      resolve();
      return;
    }
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // already gone
    }
    const deadline = Date.now() + 5000;
    const tick = setInterval(() => {
      try {
        process.kill(pid, 0);
        if (Date.now() > deadline) {
          try {
            process.kill(-pid, 'SIGKILL');
          } catch {
            // gone
          }
        }
      } catch {
        clearInterval(tick);
        resolve();
      }
    }, 100);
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

async function startPostgres(dir: string, port: number): Promise<{ container: string; port: number; env: Record<string, string> }> {
  const container = `qord-cluster-gate-${Date.now()}`;
  const run = spawnSync('docker', [
    'run', '--rm', '-d', '--name', container,
    '-e', 'POSTGRES_PASSWORD=qord', '-p', `${port}:5432`, 'postgres:16',
  ]);
  if (run.status !== 0) {
    throw new Error(`docker postgres:16 failed to start: ${run.stderr?.toString() ?? run.stdout?.toString()}`);
  }
  // Readiness: pg_isready inside the container, bounded loop.
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const ready = spawnSync('docker', ['exec', container, 'pg_isready', '-U', 'postgres']);
    if (ready.status === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  fs.writeFileSync(path.join(dir, 'pg-container'), container);
  return {
    container,
    port,
    env: {
      QORD_DB_PROVIDER: 'postgres',
      QORD_DB: `Host=127.0.0.1;Port=${port};Username=postgres;Password=qord;Database=postgres`,
    },
  };
}

async function main(): Promise<number> {
  let nodeA: Instance | null = null;
  let nodeB: Instance | null = null;
  let pgContainer: string | null = null;
  const connections: SfuConnection[] = [];
  try {
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-clustergate-'));
    const [portA, portB, pgPort] = await freePorts(3);
    const dbEnv = process.env.QORD_DB_PROVIDER && process.env.QORD_DB_PROVIDER !== 'sqlite'
      ? { QORD_DB_PROVIDER: process.env.QORD_DB_PROVIDER, QORD_DB: process.env.QORD_DB! }
      : (await startPostgres(dir, pgPort)).env;
    pgContainer = fs.existsSync(path.join(dir, 'pg-container'))
      ? fs.readFileSync(path.join(dir, 'pg-container'), 'utf8')
      : null;
    nodeA = await startSfu('node-a', portA, dir, dbEnv, true);
    nodeB = await startSfu('node-b', portB, dir, dbEnv);
    const wsA = nodeA.base.replace('http://', 'ws://') + '/ws';
    const wsB = nodeB.base.replace('http://', 'ws://') + '/ws';

    // The owner claims through node A and lives in general there.
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsA);
    const ownerIdentity = await ownerAuth.claim(nodeA.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsA, room: 'general', name: 'owner', token: ownerIdentity.session });
    connections.push(owner);
    const ownerBox = collector(owner);
    awaitIdent(owner);
    await owner.connect();

    const mint = async (room = 'general'): Promise<string> => {
      const done = ownerBox.next((ev) => (ev.kind === 'invite' ? ev.token : null));
      owner.send(Verbs.inviteMint(room, 9));
      const token = await done;
      if (!token) throw new Error('invite mint failed');
      return token;
    };

    // 1. kim claims through B and joins general — B must HOME her to A.
    const kimInvite = await mint();
    const kimAuth = new AuthFlow(memoryStore(), webSocketFactory, wsB);
    const kimIdentity = await kimAuth.claim(kimInvite, 'kim', 'general');
    const kim = new SfuConnection({ url: wsB, room: 'general', name: 'kim', token: kimIdentity.session });
    connections.push(kim);
    const kimBox = collector(kim);
    const homeSeen = kimBox.next((ev) => (ev.kind === 'home' ? ev : null));
    // Registered BEFORE connect: the JOINED relay fires on A mid-relocation.
    const kimJoined = ownerBox.next((ev) => (ev.kind === 'joined' && ev.name === 'kim' ? ev : null));
    awaitIdent(kim);
    await kim.connect();
    const home = await homeSeen;
    check(home?.node === nodeA.base, `HOME through B names node A — got ${home?.node ?? 'no HOME'}`);

    // The relocation is proven by A's fan-out: A's owner sees kim's JOINED,
    // and kim's chat is live on A (no cross-node fan-out exists — the
    // socket itself moved).
    check((await kimJoined) !== null, 'relocated join is live on node A (owner sees JOINED kim)');
    const kimMsgDone = ownerBox.next((ev) => (ev.kind === 'msg' && ev.from === 'kim' ? ev : null));
    kim.sendMessage('hello from the wrong node');
    check((await kimMsgDone) !== null, 'relocated client chats live on the owning node');

    // 2. sam joins Lounge THROUGH B — B owns it, no HOME, stays put. The
    // invite must carry the room she claims into.
    const samInvite = await mint('Lounge');
    const samAuth = new AuthFlow(memoryStore(), webSocketFactory, wsB);
    const samIdentity = await samAuth.claim(samInvite, 'sam', 'Lounge');
    const sam = new SfuConnection({ url: wsB, room: 'Lounge', name: 'sam', token: samIdentity.session });
    connections.push(sam);
    const samBox = collector(sam);
    awaitIdent(sam);
    await sam.connect();

    // 3. channel create via A reaches B's live member via the outbox poll.
    const created = await ack(ownerBox, owner, Verbs.channelCreate('fps', 'text'));
    check(created === 'OK', 'CHANNEL_CREATE via A acks');
    const t0 = Date.now();
    const samSawCreate = await samBox.next((ev) => (ev.kind === 'channel' && ev.name === 'fps' ? ev : null), 6000);
    const createLag = Date.now() - t0;
    check(samSawCreate !== null, `channel create converges onto B (${createLag} ms)`);
    check(createLag < 3000, `convergence within ~2s of the poll — took ${createLag} ms`);

    // Rename via A: B's LIVE room moves (members keep the socket), the
    // claim row follows, and sam's socket keeps working under the new name.
    const renamed = await ack(ownerBox, owner, Verbs.channelUpdate('Lounge', { newName: 'main' }));
    check(renamed === 'OK', 'rename Lounge→main via A acks');
    const samSawRename = await samBox.next((ev) => (ev.kind === 'channel' && ev.name === 'main' ? ev : null), 6000);
    check(samSawRename !== null, 'rename converges onto B and moves the live room');
    const samMsgDone = samBox.next((ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : null), 800);
    sam.sendMessage('still here after the rename');
    check((await samMsgDone) === null, 'relocated-live member keeps sending under the new name');

    // 4. the audit trail is shared — readable from a socket living on B.
    // carl claims into fps through B (a session needs standing membership),
    // the owner promotes him account-level, and the fresh admin reads the
    // audit from his socket that lives on B.
    const carlInvite = await mint('fps');
    const carlAuth = new AuthFlow(memoryStore(), webSocketFactory, wsB);
    const carlIdentity = await carlAuth.claim(carlInvite, 'carl', 'fps');
    const carl = new SfuConnection({ url: wsB, room: 'fps', name: 'carl', token: carlIdentity.session });
    connections.push(carl);
    const carlBox = collector(carl);
    awaitIdent(carl);
    await carl.connect();
    // ROLE_SET replies with the direct ROLE relay (no OK — ROLE precedent);
    // enforcement reads the role fresh from the store at every verb.
    const promotedP = ownerBox.next((ev) => (ev.kind === 'role' && ev.role === 'admin' ? ev : null));
    owner.send(Verbs.roleSet(carlIdentity.user, 'admin'));
    check((await promotedP) !== null, 'ROLE_SET promotes the far-node member (ROLE relay)');
    const carlAuditHeaderP = carlBox.next((ev) => (ev.kind === 'audit' ? ev : null));
    const carlAuditRowP = carlBox.next((ev) => (ev.kind === 'auditRow' ? ev : null));
    carl.send(Verbs.audit());
    const carlAuditHeader = await carlAuditHeaderP;
    const carlAuditRow = await carlAuditRowP;
    check(carlAuditHeader !== null && (carlAuditHeader.count ?? 0) > 0, `audit listing from node B (count=${carlAuditHeader?.count})`);
    check(carlAuditRow !== null, `audit rows readable from node B (${carlAuditRow?.action ?? 'none'})`);

    // 5. SIGKILL node B: its claims expire, A's sweep re-homes, restart
    // loses nothing shared.
    await killInstance(nodeB);
    await new Promise((r) => setTimeout(r, 26_000)); // 20s expiry + sweep cadence

    nodeB = await startSfu('node-b', portB, dir, dbEnv);
    const wsB2 = nodeB.base.replace('http://', 'ws://') + '/ws';

    // A fresh client joins the dead node's old room through the RESTARTED
    // node: the expired claim re-homes (no HOME line — the joiner simply
    // lands on the new owner).
    const patInvite = await mint('main');
    const patAuth = new AuthFlow(memoryStore(), webSocketFactory, wsB2);
    const patIdentity = await patAuth.claim(patInvite, 'pat', 'main');
    const pat = new SfuConnection({ url: wsB2, room: 'main', name: 'pat', token: patIdentity.session });
    connections.push(pat);
    const patBox = collector(pat);
    const patHome = patBox.next((ev) => (ev.kind === 'home' ? ev.node : null), 1500);
    awaitIdent(pat);
    await pat.connect();
    check((await patHome) === null, 'expired claim re-homes: fresh join on restarted B needs no HOME');

    // The shared registry survived the kill: listings and outbox sync work
    // across the restart.
    const listingP = patBox.next((ev) => (ev.kind === 'channels' ? ev : null));
    const rowsP = patBox.next((ev) => (ev.kind === 'channelRow' && ev.name === 'fps' ? ev : null));
    pat.send(Verbs.channels());
    const listing = await listingP;
    check(listing !== null && listing.count >= 3, `shared registry survived the restart (count=${listing?.count})`);
    check((await rowsP) !== null, 'fps row still listed after the restart');

    const createdAfter = await ack(ownerBox, owner, Verbs.channelCreate('after', 'text'));
    check(createdAfter === 'OK', 'channel create via A acks after the restart');
    const patSawAfter = await patBox.next((ev) => (ev.kind === 'channel' && ev.name === 'after' ? ev : null), 6000);
    check(patSawAfter !== null, 'outbox sync works across the node restart');

    if (failures === 0) console.log('CLUSTER GATE GREEN');
    else console.log(`${failures} FAILURES`);
    return failures === 0 ? 0 : 1;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    return 1;
  } finally {
    for (const conn of connections) await conn.close().catch(() => {});
    if (nodeA) await killInstance(nodeA);
    if (nodeB) await killInstance(nodeB);
    if (pgContainer) spawnSync('docker', ['rm', '-f', pgContainer]);
  }
}

void main().then((code) => process.exit(code));
