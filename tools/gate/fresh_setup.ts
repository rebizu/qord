// Fresh-install setup live gate (fresh-install-setup_20261001): the PACKAGED
// container (deploy/Dockerfile image, built beforehand) on a fresh volume.
// Proves the login-screen walkthrough end to end in real Chrome (CDP, native
// gate plumbing): fresh boot → setup card renders → a wrong boot_ token
// shows the server's ERR inline and keeps the card → the real token claims
// the OWNER account into #general through the normal CLAIM flow → a second,
// session-less visitor sees the classic login (hasOwner true) — plus the
// wire-level hasOwner transitions on /auth/methods.
//
//   docker build -f deploy/Dockerfile -t qord:setup-live .
//   pnpm --filter @qord/gate fresh-setup
//   pnpm --filter @qord/gate fresh-setup -- --image qord:setup-live
// (starts its own container on an ephemeral port with a throwaway volume,
//  screenshots under /tmp/qord-setup-live/, tears everything down)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const SHOT_DIR = '/tmp/qord-setup-live';
const imageArg = process.argv.indexOf('--image');
const IMAGE = imageArg > 0 ? process.argv[imageArg + 1]! : 'qord:setup-live';

// ------------------------------------------------------------- plumbing

interface CdpTarget {
  url: string;
  type: string;
  title: string;
  webSocketDebuggerUrl: string;
}

function httpGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

class CdpWs {
  private socket: import('node:net').Socket | null = null;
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
        resolve(); // do NOT req.destroy() — kills the upgraded socket
      });
      req.on('response', () => reject(new Error('devtools ws: no upgrade')));
      req.on('error', reject);
      req.end();
    });
  }

  evaluate(expression: string, timeoutMs = 10_000): Promise<unknown> {
    return this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, timeoutMs).then((res) => {
      const { result, exceptionDetails } = res as {
        result?: { value?: unknown };
        exceptionDetails?: unknown;
      };
      // A method-level CDP error arrives as { error } — silently returning
      // undefined here once cost a full debug cycle (the poll just saw
      // `undefined` with no clue why).
      if (!result && !exceptionDetails) {
        throw new Error(`evaluate ${expression.slice(0, 40)} failed: ${JSON.stringify(res).slice(0, 200)}`);
      }
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails)}`);
      }
      return result?.value;
    });
  }

  send(method: string, params: object, timeoutMs = 10_000): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, resolve);
      const payload = Buffer.from(JSON.stringify({ id, method, params }));
      try {
        this.frame(payload, 0x1);
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`devtools ws: ${method} timed out`));
      }, timeoutMs);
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
    const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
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
        this.frame(payload, 0xa);
        continue;
      }
      if (opcode !== 0x1) continue;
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

// Interactions are stateless IIFEs evaluated per call: a persistent
// window.__qg helper object vanished across late page reloads and turned
// DOM-correct pages into false failures — page-side state was the entire
// flake class, so checks and interactions carry none.
function evalInput(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}

function evalClick(text: string): string {
  return `(() => {
    const el = [...document.querySelectorAll('button, li')].find(
      (b) => b.textContent && b.textContent.trim().toLowerCase() === ${JSON.stringify(text)});
    if (!el) return false;
    el.click();
    return true;
  })()`;
}

async function pollPage(ws: CdpWs, expression: string, label: string, timeoutMs: number): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    last = await ws.evaluate(expression);
    if (last && last !== 'false') return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  let where = '';
  try {
    where = String(await ws.evaluate(
      `JSON.stringify({ href: location.href, ready: document.readyState, qg: typeof window.__qg, app: document.querySelector('#app') ? document.querySelector('#app').children.length : -1 })`));
    await screenshot(ws, `${SHOT_DIR}/debug-${label.replace(/\W+/g, '-')}.png`);
  } catch (e) {
    where = `diag failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  throw new Error(`page poll timeout: ${label} (last: ${String(last)}) [${where}]`);
}

async function screenshot(ws: CdpWs, file: string): Promise<void> {
  const res = await ws.send('Page.captureScreenshot', { format: 'png' }) as { data?: string };
  fs.writeFileSync(file, Buffer.from(res?.data ?? '', 'base64'));
  console.log(`  ..  screenshot ${file}`);
}

// Two sequential free-port probes can return the SAME just-released port
// (clustering-gate lesson): the caller retries docker run on failure.
async function freePort(): Promise<number> {
  const net = await import('node:net');
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function launchChrome(debugPort: number, base: string, tag: string): ChildProcess {
  return spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${SHOT_DIR}/profile-${tag}`,
    '--no-first-run',
    `${base}/`,
  ], { stdio: 'ignore', detached: true });
}

/// chrome.kill() only signals the main process — a surviving child keeps the
/// CDP port AND the singleton lock (native-gate leaked-shell lesson). Kill
/// the whole group.
function killTree(proc: ChildProcess): void {
  if (proc.pid === undefined) return;
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

async function openPage(debugPort: number, base: string): Promise<{ chrome: ChildProcess; ws: CdpWs }> {
  const chrome = launchChrome(debugPort, base, `${debugPort}`);
  let page: CdpTarget | null = null;
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && !page) {
    try {
      const targets = JSON.parse(await httpGet(`http://127.0.0.1:${debugPort}/json/list`)) as CdpTarget[];
      page = targets.find((t) => t.type === 'page' && t.url.startsWith(base)) ?? null;
    } catch {
      // devtools endpoint not up yet
    }
    if (!page) await new Promise((r) => setTimeout(r, 400));
  }
  if (!page) {
    killTree(chrome);
    throw new Error('chrome never opened the web client');
  }
  const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
  // /json/list can surface the target while the navigation is still in
  // flight; evaluating before the document commits errors out. Wait for
  // readyState complete before driving the page.
  const readyDeadline = Date.now() + 20_000;
  for (;;) {
    try {
      if (await ws.evaluate(`document.readyState`) === 'complete') break;
    } catch {
      // context not up yet — retry
    }
    if (Date.now() > readyDeadline) throw new Error('page never reached readyState complete');
    await new Promise((r) => setTimeout(r, 250));
  }
  return { chrome, ws };
}

// ------------------------------------------------------------- main

async function main(): Promise<number> {
  console.log(`Fresh-install setup live gate vs packaged image ${IMAGE}`);
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const debugPort = await freePort();
  // One debug port PER chrome: a killed chrome's surviving children hold the
  // port, so visitor 2 must never reuse visitor 1's.
  const debugPort2 = await freePort();
  let httpPort = await freePort();
  const name = `qord-setup-live-${process.pid}`;
  const volume = `qord-setup-live-${process.pid}`;
  const base = `http://127.0.0.1:${httpPort}`;

  spawnSync('docker', ['volume', 'create', volume]);
  let run = spawnSync('docker',
    ['run', '-d', '--name', name, '-p', `${httpPort}:8080`, '-v', `${volume}:/data`, IMAGE]);
  if (run.status !== 0) {
    // The classic just-released-port collision: probe again, retry once.
    httpPort = await freePort();
    const retryBase = `http://127.0.0.1:${httpPort}`;
    run = spawnSync('docker',
      ['run', '-d', '--name', name, '-p', `${httpPort}:8080`, '-v', `${volume}:/data`, IMAGE]);
    if (run.status !== 0) {
      console.error(`docker run failed: ${run.stderr.toString()}`);
      return 1;
    }
    console.log(`  ..  container ${name} on ${retryBase} (retried port)`);
  } else {
    console.log(`  ..  container ${name} on ${base}`);
  }

  try {
    // Health: /auth/methods answers and reports the fresh install.
    let methods = '';
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const res = await httpGet(`${base}/auth/methods`);
        if (res.includes('hasOwner')) {
          methods = res;
          break;
        }
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    check(methods !== '', 'container serves /auth/methods');
    const fresh = JSON.parse(methods) as { hasOwner?: boolean; providers?: unknown[] };
    check(fresh.hasOwner === false, 'fresh boot: hasOwner false');
    check(Array.isArray(fresh.providers), 'payload still carries providers');

    // The token only lives in the container log — the gate digs it out the
    // way the hoster does.
    const logs = spawnSync('docker', ['logs', name]).stdout.toString();
    const bootToken = /boot_[A-Za-z0-9]+/.exec(logs)?.[0] ?? '';
    check(bootToken.startsWith('boot_'), 'bootstrap token found in the container log');

    // --- visitor 1: the setup card, wrong-token refusal, the real claim.
    const first = await openPage(debugPort, base);
    try {
      await pollPage(first.ws,
        `document.querySelector('input[placeholder="boot_…"]') !== null`,
        'setup card', 15_000);
      const commandShown = await first.ws.evaluate(
        `[...document.querySelectorAll('code')].some((c) => c.textContent === 'docker compose logs qord | grep bootstrap')`);
      check(commandShown === true, 'card shows the exact log-grep command');
      check(await first.ws.evaluate(
        `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'copy')`) === true,
        'card has a copy button');
      check(await first.ws.evaluate(`location.origin + '/'`) === `${base}/`,
        'served client is the packaged webdist');
      await screenshot(first.ws, `${SHOT_DIR}/1-fresh-card.png`);

      // Copy click must not throw (clipboard may be denied headless — the
      // card catches and keeps the command visible).
      await first.ws.evaluate(evalClick('copy'));
      check(true, 'copy button clicked without breaking the card');

      // Wrong token: the server's ERR shows inline and the card stays.
      await first.ws.evaluate(evalInput('input[placeholder="alice"]', 'opa'));
      await first.ws.evaluate(evalInput('input[placeholder="boot_…"]', 'boot_wrongtoken'));
      await first.ws.evaluate(evalClick('claim owner account'));
      await pollPage(first.ws,
        `document.querySelector('.error') !== null && document.querySelector('.error').textContent.length > 0`,
        'inline ERR on wrong token', 15_000);
      const errText = await first.ws.evaluate(`document.querySelector('.error').textContent`);
      check(typeof errText === 'string' && errText.length > 0,
        `wrong token shows the server's refusal inline (${JSON.stringify(errText)})`);
      check(await first.ws.evaluate(
        `document.querySelector('input[placeholder="boot_…"]') !== null`) === true,
        'card stays up after the refusal');
      await screenshot(first.ws, `${SHOT_DIR}/2-wrong-token.png`);

      // The real token claims the owner straight into #general.
      await first.ws.evaluate(evalInput('input[placeholder="boot_…"]', bootToken));
      await first.ws.evaluate(evalClick('claim owner account'));
      await pollPage(first.ws, `document.querySelector('.voice-channel') !== null`, 'chat as owner', 15_000);
      check(true, 'owner claimed through the card and landed in #general');
      await screenshot(first.ws, `${SHOT_DIR}/3-owner-chat.png`);

      const after = JSON.parse(await httpGet(`${base}/auth/methods`)) as { hasOwner?: boolean };
      check(after.hasOwner === true, 'after the claim: hasOwner true on the wire');
    } finally {
      killTree(first.chrome);
      first.ws.close();
    }

    // --- visitor 2: a session-less browser sees the classic login.
    const second = await openPage(debugPort2, base);
    try {
      await pollPage(second.ws,
        `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`,
        'classic login form', 15_000);
      check(await second.ws.evaluate(
        `document.querySelector('input[placeholder="boot_…"]') === null`) === true,
        'second visitor: no setup card');
      check(await second.ws.evaluate(
        `document.body.textContent.includes('fresh install — claim the owner account') === false`) === true,
        'second visitor: no fresh-install walkthrough');
      await screenshot(second.ws, `${SHOT_DIR}/4-second-visit.png`);
    } finally {
      killTree(second.chrome);
      second.ws.close();
    }
  } finally {
    spawnSync('docker', ['kill', name]);
    spawnSync('docker', ['rm', '-f', name]);
    spawnSync('docker', ['volume', 'rm', '-f', volume]);
  }

  console.log(failures === 0 ? 'fresh-setup gate: all green' : `fresh-setup gate: ${failures} FAILURES`);
  return failures;
}

declare const process: {
  exit(code?: number): never;
  argv: string[];
  pid: number;
  env: Record<string, string | undefined>;
};
void main().then((code) => process.exit(code));
