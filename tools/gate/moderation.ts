// Moderation live gate (moderation-core_20260929 phase 5): ONE real SFU on
// a fresh database, three node clients — owner→moderator, target,
// bystander. Proves the full moderation round trip over the wire:
// ROLE_SET grant, KICK (relay + close + re-entry refusal), MUTE (live
// teardown + publish/subscribe refusal) / UNMUTE recovery, MSGDEL
// (tombstone relay + FTS honesty), BAN (AUTH seam) / UNBAN recovery.
//
//   pnpm --filter @qord/gate moderation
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
    const timer = setTimeout(() => reject(new Error('sfu did not start (30s)')), 30_000);
    child.stdout!.on('data', (chunk) => {
      out += String(chunk);
      const wsMatch = /ws url  : http:\/\/127\.0\.0\.1:(\d+)ws/.exec(out);
      const bootMatch = /(boot_[0-9A-Fa-f]+)/.exec(out);
      if (wsMatch && bootMatch) {
        clearTimeout(timer);
        resolve({ proc: child, base: `http://127.0.0.1:${wsMatch[1]}`, boot: bootMatch[1] });
      }
    });
    child.stderr!.on('data', (chunk) => {
      out += String(chunk);
    });
  });
}

/** Stops the gate's SFU instance. */
function stopSfu(instance: Instance): void {
  instance.proc.kill('SIGTERM');
}

/** Waits for the next room event rendered as its wire prefix. */
function expectEvent(conn: SfuConnection, render: (ev: ServerEvent) => string | null, label = 'event', timeoutMs = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timeout waiting for: ${label}`));
    }, timeoutMs);
    const off = conn.events.add((ev: ServerEvent) => {
      const rendered = render(ev);
      if (rendered !== null) {
        clearTimeout(timer);
        off();
        resolve(rendered);
      }
    });
  });
}

/** Waits for a direct ERR on the connection after the caller acts. */
function expectErr(conn: SfuConnection, act: () => void, timeoutMs = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error('timeout expecting ERR'));
    }, timeoutMs);
    const off = conn.events.add((ev: ServerEvent) => {
      if (ev.kind === 'err') {
        clearTimeout(timer);
        off();
        resolve(ev.reason);
      }
    });
    act();
  });
}

async function main(): Promise<number> {
  console.log('moderation live gate');
  console.log('  building the SFU…');
  const build = spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q', '--nologo'], {
    stdio: 'inherit',
  });
  if (build.status !== 0) {
    console.log('FAIL  sfu build');
    return 1;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-mod-gate-'));
  let sfu: Instance | null = null;
  try {
    sfu = await startSfu(dir);
    console.log(`  sfu: ${sfu.base}`);
    const wsUrl = `ws://${new URL(sfu.base).host}/ws`;

    // Owner claims the bootstrap and mints the invites.
    const ownerStore = memoryStore();
    const ownerAuth = new AuthFlow(ownerStore, webSocketFactory, wsUrl);
    await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({
      url: wsUrl, room: 'general', name: 'owner', token: ownerStore.get('qord.session')!,
    });
    await owner.connect();

    const mint = async (): Promise<string> => {
      const done = expectEvent(owner, (ev) => (ev.kind === 'invite' ? ev.token : null), 'INVITE');
      owner.send(Verbs.inviteMint('general', 9));
      return done;
    };
    const modInvite = await mint();
    const targetInvites = [await mint(), await mint(), await mint(), await mint()];
    const bystanderInvite = await mint();

    // Mod claims; owner ROLE_SETs moderator (ROLE is the direct reply).
    const modAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const modIdentity = await modAuth.claim(modInvite, 'mod', 'general');
    const mod = new SfuConnection({ url: wsUrl, room: 'general', name: 'mod', token: modIdentity.session });
    const modIdent = awaitIdent(mod);
    await mod.connect();
    const modUserId = (await modIdent)!.user;

    const roleDone = expectEvent(owner, (ev) => {
      if (ev.kind === 'err') return `ERR: ${ev.reason}`;
      return ev.kind === 'role' ? `ROLE user=${ev.user} role=${ev.role}` : null;
    }, 'ROLE');
    owner.send(Verbs.roleSet(modUserId, 'moderator'));
    const roleLine = await roleDone;
    check(roleLine === `ROLE user=${modUserId} role=moderator`, `ROLE_SET grants moderator (got: ${roleLine})`);

    // The target's FIRST entry claims a fresh account (its id sticks for
    // the whole gate — moderation is account-scoped).
    const joinWithSession = async (invite: string): Promise<{ conn: SfuConnection; userId: number }> => {
      const auth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
      const identity = await auth.claim(invite, 'target', 'general');
      const conn = new SfuConnection({
        url: wsUrl, room: 'general', name: 'target', token: identity.session,
      });
      const ident = awaitIdent(conn);
      await conn.connect();
      return { conn, userId: (await ident)!.user };
    };

    // Recovery entries use THE SAME ACCOUNT: the client resume flow —
    // session AUTH refused (membership gone/banned, identity kept), then
    // the invite on the same socket re-admits the original account.
    const rejoinTarget = async (sessionToken: string, invite: string, userId: number): Promise<SfuConnection> => {
      // Multi-token resume flow (the voice-session pattern): session AUTH
      // first (refused post-kick, identity kept), the invite grants and
      // attaches. The old form — a failed connect() plus a manual
      // authWithToken — now fights SfuConnection's reconnect machinery:
      // the failed handshake keeps retrying ses and its refusals race the
      // mute checks ('not a member of this room' won).
      const conn = new SfuConnection({
        url: wsUrl, room: 'general', name: 'target', token: sessionToken,
        authTokens: [sessionToken, invite],
      });
      await conn.connect();
      // The connect handshake buffered its own ses-refusal err — drop the
      // replay buffer so later expectErr waiters see only live traffic
      // (SfuEvent replays to new subscribers; the stale refusal won).
      conn.events.clearBuffer();
      return conn;
    };
    const bystanderAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const bystanderIdentity = await bystanderAuth.claim(bystanderInvite, 'bystander', 'general');
    const bystander = new SfuConnection({
      url: wsUrl, room: 'general', name: 'bystander', token: bystanderIdentity.session,
    });
    await bystander.connect();

    // --- KICK: relay to everyone, target re-entry refused ----------------
    let target = await joinWithSession(targetInvites[0]);
    const targetUserId = target.userId;
    {
      const modOk = expectEvent(mod, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'mod OK');
      const observer = expectEvent(bystander,
        (ev) => (ev.kind === 'kicked' ? `KICKED user=${ev.user} by=${ev.by}` : null));
      const victim = expectEvent(target.conn,
        (ev) => (ev.kind === 'kicked' ? `KICKED user=${ev.user} by=${ev.by}` : null));
      mod.send(Verbs.kick('general', String(targetUserId)));
      const kickAck = await modOk;
      check(kickAck === 'OK', `moderator KICK acked (got: ${kickAck}, target=${targetUserId})`);
      check((await observer).includes(`user=${targetUserId}`), 'bystander sees KICKED');
      check((await victim).includes('by=mod#'), 'target sees KICKED with the moderator label');

      // Re-entry on the same session: membership is gone.
      const rejoin = new SfuConnection({
        url: wsUrl, room: 'general', name: 'target', token: sessionTokenOf(target.conn),
      });
      let refused = '';
      try {
        await rejoin.connect();
      } catch (e) {
        refused = e instanceof Error ? e.message : String(e);
      }
      check(refused.includes('not a member'), 'kicked target re-entry refused (membership removed)');
      void rejoin;
    }

    // --- MUTE: publish refusal, live teardown, UNMUTE restore ------------
    target.conn = await rejoinTarget(sessionTokenOf(target.conn), targetInvites[1], targetUserId);
    {
      const pubOk = expectEvent(target.conn, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'target pub OK');
      target.conn.send(Verbs.publish(7, 'audio'));
      check((await pubOk) === 'OK', 'target publishes audio');

      const modOk = expectEvent(mod, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'mod OK');
      const tornDown = expectEvent(target.conn,
        (ev) => (ev.kind === 'unpublished' ? `UNPUBLISHED sid=${ev.sid}` : null));
      mod.send(Verbs.mute('general', String(targetUserId)));
      check((await modOk) === 'OK', 'moderator MUTE acked');
      check((await tornDown) === 'UNPUBLISHED sid=7', 'live audio torn down server-side');

      const publishRefused = expectErr(target.conn, () => target.conn.send(Verbs.publish(8, 'audio')));
      const muteReason = await publishRefused;
      check(muteReason.includes('muted'), `muted publish refused with the muted reason (got: '${muteReason}')`);
      // Listening to someone else's live audio is gated too: the owner
      // publishes and the muted target cannot subscribe to that sid.
      const ownerPub = expectEvent(owner, (ev) => (ev.kind === 'ok' ? 'OK' : null));
      owner.send(Verbs.publish(8, 'audio'));
      await ownerPub;
      const subscribeRefused = expectErr(target.conn,
        () => target.conn.send(Verbs.subscribe(8, 'auto')));
      const subReason = await subscribeRefused;
      check(subReason.includes('muted'), `muted audio subscribe refused (got: '${subReason}')`);

      const unmuteOk = expectEvent(mod, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'unmute OK');
      mod.send(Verbs.unmute('general', String(targetUserId)));
      check((await unmuteOk) === 'OK', 'UNMUTE acked');
      const republish = expectEvent(target.conn, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'target republish OK');
      target.conn.send(Verbs.publish(9, 'audio'));
      check((await republish) === 'OK', 'UNMUTE restores publishing');
    }

    // --- MSGDEL: tombstone relay + FTS honesty ---------------------------
    {
      const posted = expectEvent(target.conn,
        (ev) => (ev.kind === 'msg' && ev.text === 'the forbidden plan' && ev.id !== undefined ? String(ev.id) : null));
      target.conn.send(Verbs.msg('the forbidden plan'));
      const messageId = Number(await posted);

      const modOk = expectEvent(mod, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'mod OK');
      const roomSaw = expectEvent(bystander, (ev) => (ev.kind === 'msgdel' ? `MSGDEL msg=${ev.msg}` : null));
      mod.send(Verbs.msgDel(messageId));
      check((await modOk) === 'OK', 'moderator MSGDEL acked');
      check((await roomSaw) === `MSGDEL msg=${messageId}`, 'tombstone relay reaches the room');

      const searchDone = expectEvent(owner,
        (ev) => (ev.kind === 'searched' ? `SEARCHED count=${ev.count}` : null));
      owner.send(Verbs.search('general', 'forbidden'));
      check((await searchDone) === 'SEARCHED count=0', 'FTS no longer serves the deleted text');
    }

    // --- BAN: AUTH seam, BANLIST, UNBAN recovery -------------------------
    {
      const modOk = expectEvent(mod, (ev) => (ev.kind === 'err' ? `ERR: ${ev.reason}` : ev.kind === 'ok' ? 'OK' : null), 'mod OK');
      mod.send(Verbs.ban('general', String(targetUserId), { reason: 'gate test' }));
      check((await modOk) === 'OK', 'moderator BAN acked');

      const rejoin = new SfuConnection({
        url: wsUrl, room: 'general', name: 'target', token: sessionTokenOf(target.conn),
      });
      let refused = '';
      try {
        await rejoin.connect();
      } catch (e) {
        refused = e instanceof Error ? e.message : String(e);
      }
      check(refused.includes('banned'), 'banned target refused at AUTH with the banned reason');
      void rejoin;

      const listDone = expectEvent(mod, (ev) => (ev.kind === 'bans' ? `BANS count=${ev.count}` : null));
      mod.send(Verbs.banList('general'));
      check((await listDone) === 'BANS count=1', 'BANLIST lists the active ban');

      const unbanOk = expectEvent(mod, (ev) => (ev.kind === 'ok' ? 'OK' : null));
      mod.send(Verbs.unban('general', String(targetUserId)));
      check((await unbanOk) === 'OK', 'UNBAN acked');

      await rejoinTarget(sessionTokenOf(target.conn), targetInvites[3], targetUserId);
      check(true, 'unbanned target re-joins via the resume flow');
    }

    console.log(failures === 0 ? 'MODERATION GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    if (sfu) stopSfu(sfu);
    await new Promise((r) => setTimeout(r, 800));
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // the SFU may still be flushing its temp dir — the gate is done
    }
  }
}

/** The session token a client connected with (kept on the connection's
 * construction options — the re-entry probes reuse it). */
function sessionTokenOf(conn: SfuConnection): string {
  return (conn as unknown as { options: { token: string } }).options.token;
}

main().then((code) => process.exit(code === 0 ? 0 : 1));
