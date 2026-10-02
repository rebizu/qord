// Federation live gate (federation-client_20260928 phase 5): TWO real SFU
// instances on fresh databases. Proves the invite-link story end to end —
// claim on A, mint on B, parse B's join URL, claim on B with the prefilled
// name, sessions stored origin-scoped and refused cross-origin — plus the
// manifest, the /join page, and wildcard CORS with preflights, in-gate.
//
//   pnpm --filter @qord/gate federation
// (builds the SFU, spawns two instances on ephemeral ports, tears down)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AuthFlow,
  SfuConnection,
  Verbs,
  awaitIdent,
  parseJoinLink,
  scopedStore,
  webSocketFactory,
  ServerList,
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

/** Map-backed AuthStore (exposes the raw map for scoping assertions). */
function memoryStore(): AuthStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

interface Instance {
  proc: ChildProcess;
  base: string;
  boot: string;
}

/** Spawns one SFU on a fresh db; resolves once the startup banner carries
 * the ws url and the one-shot bootstrap token. */
function startSfu(dir: string, name: string): Promise<Instance> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'dotnet',
      ['run', '--project', path.join(REPO, 'server', 'Qord.Sfu'), '--no-build'],
      {
        env: {
          ...process.env,
          QORD_DB: process.env.QORD_DB_PROVIDER && process.env.QORD_DB_PROVIDER !== 'sqlite'
            ? `${process.env.QORD_DB};Database=${name}_gate`
            : path.join(dir, `${name}.db`),
          QORD_RECORDINGS: path.join(dir, `${name}-recordings`),
          QORD_CLIPS: path.join(dir, `${name}-clips`),
          QORD_URLS: 'http://127.0.0.1:0',
          Server__Name: name === 'a' ? 'Alpha Hub' : 'Beta Hub',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    const timer = setTimeout(() => reject(new Error(`${name}: server did not start (30s)`)), 30_000);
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
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== null && code !== 0) reject(new Error(`${name}: exited ${code}\n${out.slice(-800)}`));
    });
  });
}

function stopSfu(instance: Instance): void {
  instance.proc.kill('SIGTERM');
}

/** Mints an invite on a server as its owner; returns the raw token. */
async function mintInvite(base: string, boot: string): Promise<string> {
  const store = memoryStore();
  const auth = new AuthFlow(store, webSocketFactory, `ws://${new URL(base).host}/ws`);
  await auth.claim(boot, 'owner', 'general');
  const conn = new SfuConnection({
    url: `ws://${new URL(base).host}/ws`,
    room: 'general',
    name: 'owner',
    token: store.map.get('qord.session')!,
  });
  await conn.connect();
  const invite = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('invite mint timed out')), 5000);
    conn.events.add((ev: ServerEvent) => {
      if (ev.kind === 'invite') {
        clearTimeout(timer);
        resolve(ev.token);
      }
    });
    conn.send(Verbs.inviteMint('general', 5));
  });
  conn.close();
  return invite;
}

async function main(): Promise<number> {
  console.log('federation two-server live gate');
  console.log('  building the SFU…');
  const build = spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q', '--nologo'], {
    stdio: 'inherit',
  });
  if (build.status !== 0) {
    console.log('FAIL  sfu build');
    return 1;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-fed-gate-'));
  let a: Instance | null = null;
  let b: Instance | null = null;
  try {
    a = await startSfu(dir, 'a');
    b = await startSfu(dir, 'b');
    console.log(`  a: ${a.base}  b: ${b.base}`);

    // --- manifest + join page -------------------------------------------
    const manifestA = await (await fetch(`${a.base}/.well-known/qord.json`)).json();
    check(manifestA.server === 'qord' && manifestA.name === 'Alpha Hub', 'A advertises its manifest name');
    const manifestB = await (await fetch(`${b.base}/.well-known/qord.json`)).json();
    check(manifestB.name === 'Beta Hub', 'B advertises its manifest name');

    // --- identities: claim on A, owner + invite on B ---------------------
    const storeA = memoryStore();
    const authA = new AuthFlow(scopedStore(storeA, a.base), webSocketFactory, `ws://${new URL(a.base).host}/ws`);
    const identityA = await authA.claim(a.boot, 'rene', 'general');
    check(identityA.name === 'rene', 'claimed on A as rene');

    const inviteB = await mintInvite(b.base, b.boot);
    check(inviteB.startsWith('inv_'), 'owner minted an invite on B');

    // --- the join link round trip ----------------------------------------
    const joinUrl = `${b.base}/join/${inviteB}`;
    const link = parseJoinLink(joinUrl);
    check(link !== null && link.origin === b.base && link.token === inviteB, 'join URL parses to origin B + token');

    const joinPage = await fetch(joinUrl);
    const page = await joinPage.text();
    check(joinPage.status === 200 && page.includes(inviteB) && page.includes('Beta Hub'),
      '/join page renders the token and the server identity, no auth');

    // --- foreign claim on B with the prefilled name ----------------------
    // (scopedStore exactly like the app's Login — the session must land
    // under the issuing origin, never in the legacy global key)
    const storeB = memoryStore();
    const authB = new AuthFlow(scopedStore(storeB, b.base), webSocketFactory, `ws://${new URL(b.base).host}/ws`);
    const identityB = await authB.claim(link!.token, identityA.name, 'general');
    check(identityB.name === identityA.name, 'foreign claim on B lands with the prefilled name');

    // --- origin-scoped storage (the app's ServerList semantics) ----------
    const servers = new ServerList(storeB);
    servers.upsert({ origin: b.base, name: manifestB.name, icon: manifestB.icon });
    servers.setSession(b.base, identityB.session);
    servers.setActiveOrigin(b.base);
    const scopedB = scopedStore(storeB, b.base);
    check(scopedB.get('qord.session') === identityB.session, 'B session stored under B origin only');
    check(scopedStore(storeB, a.base).get('qord.session') === null, 'A origin sees nothing of B');
    check(servers.get(b.base)?.name === 'Beta Hub', 'server entry carries the manifest identity');

    // --- a token for X is refused on Y ------------------------------------
    const cross = async (base: string, token: string): Promise<boolean> => {
      const conn = new SfuConnection({
        url: `ws://${new URL(base).host}/ws`,
        room: 'general',
        name: 'probe',
        token,
      });
      try {
        await conn.connect();
        return false; // accepted — must not happen
      } catch (e) {
        return String(e).includes('AUTH refused');
      } finally {
        try { conn.close(); } catch { /* not open */ }
      }
    };
    check(await cross(b.base, identityA.session), 'A session refused on B');
    check(await cross(a.base, identityB.session), 'B session refused on A');

    // --- wildcard CORS in-gate --------------------------------------------
    const preflight = async (path: string, method: string, headers: string): Promise<void> => {
      const res = await fetch(`${b.base}${path}`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://elsewhere.example', 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': headers },
      });
      check(res.status === 204
        && res.headers.get('access-control-allow-origin') === '*'
        && (res.headers.get('access-control-allow-headers') ?? '').includes(headers),
      `preflight ${method} ${path} answered 204 with wildcard + headers`);
    };
    await preflight('/edits', 'POST', 'content-type');
    await preflight('/recordings/1', 'GET', 'range');

    for (const path of ['/.well-known/qord.json', '/auth/methods', '/recordings/1', '/clips/x/meta', '/edits', '/bots']) {
      const res = await fetch(`${b.base}${path}`, { headers: { Origin: 'https://elsewhere.example' } });
      check(res.headers.get('access-control-allow-origin') === '*', `GET ${path} carries wildcard CORS`);
    }
    const home = await fetch(`${b.base}/`, { headers: { Origin: 'https://elsewhere.example' } });
    check(home.headers.get('access-control-allow-origin') === null, 'static root stays CORS-free');

    console.log(failures === 0 ? 'FEDERATION GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    if (a) stopSfu(a);
    if (b) stopSfu(b);
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().then((code) => process.exit(code === 0 ? 0 : 1));
