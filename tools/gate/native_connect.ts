// Native GA live-check (native-ga_20260923): drives the shell's connect
// flow end-to-end against a live SFU by launching Electron with
// --remote-debugging-port and steering the connect page over the DevTools
// protocol (stdlib-only WS client — no new deps). Scenarios:
//   A  first run (clean config home)          → connect page
//   B  type URL + click connect in the page   → probe ok, saved, server loads
//   C  relaunch with the saved server         → server loads directly
//   D  saved server unreachable               → back to connect with the fallback
//   E  QORD_URL env override                  → env wins, no connect page
//   node tools/gate/native_connect.cjs http://127.0.0.1:8091
import { spawn, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const REPO = path.resolve(__dirname, '..', '..');
const NATIVE_DIR = path.join(REPO, 'apps', 'native');
const ELECTRON_BIN = path.join(NATIVE_DIR, 'node_modules', '.bin', 'electron');
const DEBUG_PORT = 9223;
const DEAD_PORT = 59999; // nothing listens here — instant refusal

const SFU = process.argv[2] ?? 'http://127.0.0.1:8091';
const SFU_ROOT = SFU.endsWith('/') ? SFU : `${SFU}/`;
// `--appimage dist/qord-0.2.0.AppImage`: drive the PACKAGED binary instead
// of the dev tree (same scenarios, artifact-level evidence). Artifact
// paths resolve from the REPO ROOT, not the process cwd.
const appImageArg = process.argv.indexOf('--appimage');
const APPIMAGE =
  appImageArg >= 0 ? path.resolve(REPO, process.argv[appImageArg + 1] ?? '') : null;
// `--login inv_…`: after the connect scenarios, claim a real account in the
// web client (same running shell), then relaunch and prove the session
// resumes straight into the room UI. Token: mint via search_live.cjs
// against a bootstrap-capable SFU.
const loginArg = process.argv.indexOf('--login');
const LOGIN_TOKEN = loginArg >= 0 ? process.argv[loginArg + 1] : null;

interface CdpTarget {
  url: string;
  type: string;
  title: string;
  webSocketDebuggerUrl: string;
}

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

// ---------------------------------------------------------------- CDP HTTP

function httpGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(data));
      })
      .on('error', reject);
  });
}

async function cdpTargets(): Promise<CdpTarget[]> {
  const body = await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
  return JSON.parse(body);
}

async function waitTarget(
  pred: (t: CdpTarget) => boolean,
  label: string,
  timeoutMs = 25000,
): Promise<CdpTarget> {
  const deadline = Date.now() + timeoutMs;
  let lastSeen = '(none)';
  while (Date.now() < deadline) {
    try {
      const targets = await cdpTargets();
      const page = targets.find((t) => t.type === 'page');
      if (page) lastSeen = page.url;
      if (page && pred(page)) return page;
    } catch {
      // DevTools endpoint not up yet — keep polling.
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timeout waiting for target (${label}); last page url: ${lastSeen}`);
}

// ------------------------------------------- CDP over WebSocket (stdlib)

/** Tiny WS client just for Runtime.evaluate on a page target. */
class CdpWs {
  private socket: net.Socket | null = null;
  private buffer = Buffer.alloc(0);
  private readonly pending = new Map<number, (v: unknown) => void>();
  private nextId = 1;

  static connect(wsUrl: string): Promise<CdpWs> {
    const ws = new CdpWs();
    return ws.open(wsUrl).then(() => ws);
  }

  private open(wsUrl: string): Promise<void> {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString('base64');
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: u.hostname,
        port: Number(u.port || 80),
        path: `${u.pathname}${u.search}`,
        headers: {
          Host: u.host,
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': key,
          'Sec-WebSocket-Version': '13',
        },
      });
      req.on('upgrade', (_res, socket) => {
        this.socket = socket;
        socket.on('data', (c) => this.feed(c));
        resolve(); // do NOT req.destroy() here — it kills the upgraded socket
      });
      req.on('response', () => reject(new Error('devtools ws: no upgrade')));
      req.on('error', reject);
      req.end();
    });
  }

  /** Runtime.evaluate with the RemoteObject unwrapped to a plain value. */
  evaluate(expression: string): Promise<unknown> {
    return this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }).then((res) => {
      const { result, exceptionDetails } = res as {
        result?: { value?: unknown };
        exceptionDetails?: unknown;
      };
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails)}`);
      }
      return result?.value;
    });
  }

  private send(method: string, params: object): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, resolve);
      const payload = Buffer.from(JSON.stringify({ id, method, params }));
      try {
        this.frame(payload, 0x1);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`devtools ws: ${method} timed out`));
      }, 10000);
    });
  }

  private frame(payload: Buffer, opcode: number): void {
    if (!this.socket) throw new Error('devtools ws: not connected');
    const mask = crypto.randomBytes(4);
    let header: Buffer;
    if (payload.length < 126) {
      header = Buffer.from([0x80 | opcode, 0x80 | payload.length]);
    } else {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(payload.length, 2);
    }
    const masked = Buffer.from(
      payload.map((b, i) => b ^ mask[i % 4]),
    );
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  private feed(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const buf = this.buffer;
      if (buf.length < 2) return;
      const opcode = buf[0] & 0x0f;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (buf.length < offset + len) return;
      const payload = buf.subarray(offset, offset + len);
      this.buffer = buf.subarray(offset + len);
      if (opcode === 0x9) {
        this.frame(payload, 0xa); // ping → pong
        continue;
      }
      if (opcode !== 0x1) continue; // close/binary: not expected here
      const msg = JSON.parse(payload.toString()) as { id?: number; result?: unknown };
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        this.pending.get(msg.id)!(msg.result);
        this.pending.delete(msg.id);
      }
    }
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }
}

// ------------------------------------------------------------- electron

let proc: ChildProcess | null = null;

function launch(opts: { configHome: string; envUrl?: string }): void {
  const env: NodeJS.ProcessEnv = { ...process.env, XDG_CONFIG_HOME: opts.configHome };
  delete env.QORD_URL;
  delete env.QORD_DEV_URL;
  if (opts.envUrl) env.QORD_URL = opts.envUrl;
  const args = [`--remote-debugging-port=${DEBUG_PORT}`];
  // Sandbox helper needs setuid in constrained environments; the packaged
  // AppImage commonly requires this off outside a normal desktop session.
  const cmd = APPIMAGE ?? ELECTRON_BIN;
  if (APPIMAGE) args.push('--no-sandbox');
  else args.unshift('.');
  proc = spawn(cmd, args, {
    cwd: NATIVE_DIR,
    env,
    stdio: 'ignore',
    detached: true,
  });
}

function killShell(): Promise<void> {
  return new Promise((resolve) => {
    if (!proc || proc.pid === undefined) {
      proc = null;
      resolve();
      return;
    }
    const pid = proc.pid;
    proc = null;
    try {
      process.kill(-pid, 'SIGTERM'); // detached → own group; kill the tree
    } catch {
      // already gone
    }
    let waited = 0;
    const tick = setInterval(() => {
      try {
        process.kill(pid, 0);
        waited += 200;
        if (waited > 4000) {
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
    }, 200);
  });
}

const isConnectPage = (t: CdpTarget): boolean =>
  t.url.startsWith('file://') && t.url.endsWith('/connect.html');
const isSfuPage = (t: CdpTarget): boolean =>
  t.url === SFU || t.url === SFU_ROOT || t.url === SFU.slice(0, -1);

async function evalOnPage(target: CdpTarget, expression: string): Promise<unknown> {
  const ws = await CdpWs.connect(target.webSocketDebuggerUrl);
  try {
    return await ws.evaluate(expression);
  } finally {
    ws.close();
  }
}

/** Poll the CURRENT page target until a DOM predicate holds. */
async function waitDom(expression: string, label: string, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const page = (await cdpTargets()).find((t) => t.type === 'page');
      if (page && (await evalOnPage(page, expression))) return;
    } catch {
      // navigation races — the target list moves under us; retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`timeout waiting for DOM (${label})`);
}

// ----------------------------------------------------------------- main

async function main(): Promise<number> {
  console.log('@qord/native connect-flow live check');
  console.log(`  sfu: ${SFU}`);
  if (APPIMAGE) console.log(`  appimage: ${APPIMAGE}`);

  // Sanity: the probe endpoint must be a live qord server before blaming
  // the shell for anything.
  const methods = await httpGet(`${SFU_ROOT}auth/methods`);
  check(JSON.parse(methods).providers instanceof Array, 'SFU /auth/methods answers');

  const configHome = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-native-ga-'));
  try {
    // A: first run → connect page.
    launch({ configHome });
    const connectTarget = await waitTarget(isConnectPage, 'first-run connect page');
    check(connectTarget.url.startsWith('file://'), 'no server URL navigated on first run');
    // The CDP target's url commits before its title propagates — retry.
    let title = connectTarget.title;
    for (let i = 0; !(title.startsWith('qord') && title.includes('connect')) && i < 12; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const page = (await cdpTargets()).find((t) => t.type === 'page');
      if (page) title = page.title;
    }
    check(title.startsWith('qord') && title.includes('connect'), 'connect page title');

    // B: drive the form → probe → save → load the server.
    const ws = await CdpWs.connect(connectTarget.webSocketDebuggerUrl);
    await ws.evaluate(
      `document.getElementById('server').value = ${JSON.stringify(SFU)};
       document.getElementById('go').click(); 'clicked'`,
    );
    const serverTarget = await waitTarget(isSfuPage, 'server loaded after connect');
    check(isSfuPage(serverTarget), 'form connect loads the server build');
    ws.close();
    const saved = JSON.parse(
      fs.readFileSync(path.join(configHome, 'qord', 'qord-shell.json'), 'utf8'),
    );
    check(saved.serverUrl === SFU || saved.serverUrl === SFU_ROOT, 'server saved to qord-shell.json');

    // F+G: claim a real account in this running shell, then prove the
    // session resumes on relaunch (artifact-level login evidence).
    if (LOGIN_TOKEN) {
      // Svelte bind:value needs real input events, not bare .value writes.
      await waitDom(`!!document.querySelector('input[placeholder="alice"]')`, 'login form rendered');
      const page = (await cdpTargets()).find((t) => t.type === 'page');
      await evalOnPage(
        page!,
        `(function () {
           function setVal(sel, v) {
             var el = document.querySelector(sel);
             el.value = v;
             el.dispatchEvent(new Event('input', { bubbles: true }));
           }
           setVal('input[placeholder="alice"]', 'ga');
           setVal('input[placeholder^="tok_"]', ${JSON.stringify(LOGIN_TOKEN)});
           setVal('input[placeholder="general"]', 'general');
           var btns = document.querySelectorAll('button.primary');
           btns[btns.length - 1].click();
           return 'submitted';
         })()`,
      );
      await waitDom(`!!document.querySelector('.shell')`, 'claimed + joined (room UI)');
      check(true, 'claim login lands in the room UI');
      // The web client shares the preload bridge — the connect IPC must
      // reject it there (review fix: no server-side probe oracle).
      const denied = await evalOnPage(
        (await cdpTargets()).find((t) => t.type === 'page')!,
        `window.qord.connectToServer('http://127.0.0.1:59998').then(function (r) {
           return JSON.stringify(r);
         })`,
      );
      check(
        String(denied).includes('"ok":false'),
        `connect IPC denied from the server-hosted page (${denied})`,
      );
      await killShell();

      launch({ configHome });
      await waitDom(`!!document.querySelector('.shell')`, 'session resumed into room UI');
      check(isSfuPage((await cdpTargets()).find((t) => t.type === 'page')!), 'relaunch resumes the session (no login form)');
      await killShell();
    }

    // C: relaunch with the saved server → no connect page.
    launch({ configHome });
    check(isSfuPage(await waitTarget(isSfuPage, 'resume saved server')), 'relaunch resumes saved server');
    await killShell();

    // D: saved server dead → connect page with fallback.
    fs.writeFileSync(
      path.join(configHome, 'qord', 'qord-shell.json'),
      JSON.stringify({ serverUrl: `http://127.0.0.1:${DEAD_PORT}` }),
    );
    launch({ configHome });
    check(isConnectPage(await waitTarget(isConnectPage, 'dead-server fallback')), 'dead saved server falls back to connect page');
    await killShell();

    // E: env override wins even with a (dead) saved config — M3 dev flow.
    launch({ configHome, envUrl: SFU });
    check(isSfuPage(await waitTarget(isSfuPage, 'env override')), 'QORD_URL override loads directly');
    await killShell();
  } catch (e) {
    failures++;
    console.log(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
    await killShell();
  } finally {
    fs.rmSync(configHome, { recursive: true, force: true });
  }

  console.log(failures === 0 ? 'PASS' : `FAIL (${failures})`);
  return failures;
}

main().then((code) => {
  process.exit(code === 0 ? 0 : 1);
});
