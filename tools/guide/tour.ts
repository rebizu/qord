// Feature-guide screenshot tour (docs/GUIDE.md): boots a real dev-tree SFU
// (fresh db, refreshed webdist) plus a second instance for the federation
// shots, then drives real headless Chrome (fake cam/mic) through EVERY
// user-facing feature, saving one screenshot per feature into
// docs/guide/img/. Remote participants are node bots (example.cjs --mixed),
// member messages/reactions ride raw control connections — nothing is
// staged; every pixel is the app answering real wire traffic.
//
//   pnpm --filter @qord/web build
//   pnpm --filter @qord/guide tour
// (spawns its own servers on ephemeral ports, tears everything down)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { AuthFlow, Verbs, webSocketFactory, type AuthStore } from '@qord/protocol';

const REPO = path.resolve(__dirname, '..', '..');
const IMG = path.join(REPO, 'docs', 'guide', 'img');
const SFU_BIN = path.join(REPO, 'server', 'Qord.Sfu', 'bin', 'Debug', 'net10.0', 'Qord.Sfu');
const BOT_CJS = path.join(REPO, 'tools', 'bots', 'example.cjs');

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

// ------------------------------------------------------------- plumbing

function httpGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

interface CdpTarget {
  url: string;
  type: string;
  webSocketDebuggerUrl: string;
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
        resolve();
      });
      req.on('response', () => reject(new Error('devtools ws: no upgrade')));
      req.on('error', reject);
      req.end();
    });
  }

  evaluate(expression: string, timeoutMs = 15_000): Promise<unknown> {
    return this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, timeoutMs).then((res) => {
      const { result, exceptionDetails } = res as {
        result?: { value?: unknown };
        exceptionDetails?: unknown;
      };
      // Surface CDP method-level errors instead of masquerading as undefined.
      if (!result && !exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(res).slice(0, 200)}`);
      }
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails).slice(0, 300)}`);
      }
      return result?.value;
    });
  }

  send(method: string, params: object, timeoutMs = 15_000): Promise<unknown> {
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

function killTree(proc: ChildProcess | null): void {
  if (!proc || proc.pid === undefined) return;
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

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

// Stateless page interactions: a persistent helper object vanishes across
// reloads (fresh-setup flake), so every interaction is a per-call IIFE.
function evalInput(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}

function evalInputSend(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.closest('form').requestSubmit();
    return true;
  })()`;
}

/** Clicks the first button/li/summary whose FULL text equals (exact) or
 * contains (loose) the label — exact for short labels like rec/stop/edit
 * whose substring matches other buttons ('rec session', 'new edit'). */
function evalClick(label: string, exact = false): string {
  const body = exact ? 't === needle' : 't.includes(needle)';
  return `(() => {
    const needle = ${JSON.stringify(label.toLowerCase())};
    const el = [...document.querySelectorAll('button, li[role="button"], summary')].find(
      (b) => { const t = b.textContent && b.textContent.trim().toLowerCase(); return t && ${body}; });
    if (!el) return false;
    el.click();
    return true;
  })()`;
}

/** Trusted click via real input events — for elements whose Svelte handler
 * ignores synthetic .click() (the voice-channel li did, twice). */
async function trustedClick(ws: CdpWs, selector: string): Promise<boolean> {
  const rect = await ws.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  })()`) as string | null;
  if (!rect) return false;
  const { x, y } = JSON.parse(rect) as { x: number; y: number };
  await ws.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await ws.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  return true;
}

async function pollPage(ws: CdpWs, expression: string, label: string, timeoutMs: number): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      last = await ws.evaluate(expression);
    } catch {
      last = undefined; // context churn (navigation) — keep polling
    }
    if (last && last !== 'false') return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  let where = '';
  try {
    where = String(await ws.evaluate(
      `JSON.stringify({ href: location.href, app: document.querySelector('#app') ? document.querySelector('#app').children.length : -1, text: (document.body.textContent || '').replace(/\\s+/g, ' ').slice(0, 160) })`));
  } catch (e) {
    where = `diag failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  throw new Error(`page poll timeout: ${label} (last: ${String(last)}) [${where}]`);
}

async function screenshot(ws: CdpWs, file: string): Promise<void> {
  const res = await ws.send('Page.captureScreenshot', { format: 'png' }) as { data?: string };
  fs.writeFileSync(path.join(IMG, file), Buffer.from(res?.data ?? '', 'base64'));
  console.log(`  ..  ${file}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------- servers

interface Sfu {
  proc: ChildProcess;
  base: string;
  boot: string;
}

/** Spawns the compiled SFU binary (never `dotnet run` — the clustering-gate
 * orphan lesson) detached; kill via killTree. */
function startSfu(name: string, dbDir: string, serverName: string): Promise<Sfu> {
  return new Promise((resolve, reject) => {
    const child = spawn(SFU_BIN, [], {
      env: {
        ...process.env,
        QORD_DB: path.join(dbDir, `${name}.db`),
        QORD_RECORDINGS: path.join(dbDir, `${name}-recordings`),
        QORD_CLIPS: path.join(dbDir, `${name}-clips`),
        QORD_URLS: 'http://127.0.0.1:0',
        Server__Name: serverName,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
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

// ------------------------------------------------------------- chrome

function launchChrome(debugPort: number, url: string, tag: string): ChildProcess {
  return spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    '--window-size=1440,900',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=/tmp/qord-guide-${tag}`,
    '--no-first-run',
    url,
  ], { stdio: 'ignore', detached: true });
}

interface Page {
  chrome: ChildProcess;
  ws: CdpWs;
  debugPort: number;
}

async function openPage(base: string, url: string, tag: string): Promise<Page> {
  // Per-attempt debug ports: a dying chrome's children hold the old port
  // for a while, so retries must never reuse it (fresh-setup lesson).
  for (let attempt = 0; attempt < 3; attempt++) {
    const debugPort = await freePort();
    try {
      return await openPageOnce(debugPort, base, url, `${tag}-${attempt}`);
    } catch (e) {
      if (attempt === 2) throw e;
      console.log(`  ..  chrome retry for ${url}`);
      await sleep(1500);
    }
  }
  throw new Error('unreachable');
}

async function openPageOnce(debugPort: number, base: string, url: string, tag: string): Promise<Page> {
  const chrome = launchChrome(debugPort, url, tag);
  let page: CdpTarget | null = null;
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && !page) {
    try {
      const targets = JSON.parse(await httpGet(`http://127.0.0.1:${debugPort}/json/list`)) as CdpTarget[];
      page = targets.find((t) => t.type === 'page' && t.url.startsWith(base)) ?? null;
    } catch {
      // devtools endpoint not up yet
    }
    if (!page) await sleep(400);
  }
  if (!page) {
    let saw = 'devtools never answered';
    try {
      saw = (await httpGet(`http://127.0.0.1:${debugPort}/json/list`)).slice(0, 400);
    } catch (e) {
      saw = `list failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    killTree(chrome);
    throw new Error(`chrome never opened ${url}; saw: ${saw}`);
  }
  return { chrome, ws: await attach(page), debugPort };
}

/** Attaches to an existing target and waits for its document. */
async function attach(page: CdpTarget): Promise<CdpWs> {
  const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
  const readyDeadline = Date.now() + 20_000;
  for (;;) {
    try {
      if (await ws.evaluate(`document.readyState`) === 'complete') break;
    } catch {
      // context not up yet
    }
    if (Date.now() > readyDeadline) throw new Error('page never reached readyState complete');
    await sleep(250);
  }
  return ws;
}

async function navigate(page: Page, url: string): Promise<void> {
  await page.ws.evaluate(`location.href = ${JSON.stringify(url)}; true`);
  const prefix = url.split('?')[0]!;
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      const state = String(await page.ws.evaluate(
        `JSON.stringify({ href: location.href, ready: document.readyState })`));
      const parsed = JSON.parse(state) as { href: string; ready: string };
      if (parsed.ready === 'complete' && parsed.href.startsWith(prefix)) return;
    } catch {
      // mid-navigation
    }
    if (Date.now() > deadline) throw new Error(`navigation timeout: ${url}`);
    await sleep(300);
  }
}

// ------------------------------------------------------------- raw control

class RawControl {
  private ws: WebSocket;
  private buffer = '';
  private waiters: Array<{ prefix: RegExp; resolve: (line: string) => void }> = [];
  private seen: string[] = [];

  private constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
  }

  static open(wsUrl: string): Promise<RawControl> {
    const conn = new RawControl(wsUrl);
    return new Promise((resolve, reject) => {
      conn.ws.onopen = () => resolve(conn);
      conn.ws.onerror = () => reject(new Error('raw control connect failed'));
    });
  }

  send(line: string): void {
    this.ws.send(line + '\n');
  }

  expect(prefix: RegExp, ms = 8000): Promise<string> {
    const backlogAt = this.seen.findIndex((l) => prefix.test(l));
    if (backlogAt >= 0) return Promise.resolve(this.seen.splice(backlogAt, 1)[0]!);
    return new Promise((resolve, reject) => {
      const waiter = { prefix, resolve };
      this.waiters.push(waiter);
      setTimeout(() => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`timeout waiting for ${prefix}; seen: ${JSON.stringify(this.seen.slice(-12))}`));
      }, ms);
    });
  }

  start(): void {
    this.ws.onmessage = (ev) => {
      this.buffer += String(ev.data);
      let at: number;
      while ((at = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (!line) continue;
        this.seen.push(line);
        for (const waiter of [...this.waiters]) {
          if (waiter.prefix.test(line)) {
            this.waiters.splice(this.waiters.indexOf(waiter), 1);
            // Consume the line: an unresolved copy in the backlog would
            // hand the SAME reply to the next expect (both bots once got
            // bot #1's token this way).
            const seenAt = this.seen.lastIndexOf(line);
            if (seenAt >= 0) this.seen.splice(seenAt, 1);
            waiter.resolve(line);
          }
        }
      }
    };
  }
}

function value(line: string, key: string): string {
  const match = new RegExp(`(?:^| )${key}=([^ ]+)`).exec(line);
  return match?.[1] ?? '';
}

function memoryStore(): AuthStore {
  const map = new Map<string, string>();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}

const wsUrlFor = (base: string) => `ws://${new URL(base).host}/ws`;

async function openControl(base: string, room: string, name: string, token: string): Promise<RawControl> {
  const conn = await RawControl.open(wsUrlFor(base));
  conn.start();
  conn.send(`JOIN ${room} name=${name}`);
  await conn.expect(/^OK/);
  conn.send(`AUTH ${token}`);
  await conn.expect(/^(OK|IDENT)/);
  return conn;
}

// ------------------------------------------------------------- main

async function main(): Promise<number> {
  console.log('Feature-guide screenshot tour');
  // Sweep chromes left by crashed previous runs (they starve new launches
  // of memory). Safe here: this process's argv is "node tour.cjs", and
  // pkill excludes itself.
  spawnSync('pkill', ['-9', '-f', 'qord-guide-']);
  await sleep(500);
  fs.mkdirSync(IMG, { recursive: true });

  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-guide-'));
  // The server serves the web build from its bin webdist — refresh it so
  // the tour exercises the current client (stale-dist false-passes).
  const webdist = path.join(REPO, 'server', 'Qord.Sfu', 'bin', 'Debug', 'net10.0', 'webdist');
  fs.rmSync(webdist, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, 'apps', 'web', 'dist'), webdist, { recursive: true });
  const served = (fs.readFileSync(path.join(webdist, 'index.html'), 'utf8').match(/"([^"]*index-[^"]*\.js)"/) ?? [])[1] ?? '';
  const local = (fs.readFileSync(path.join(REPO, 'apps', 'web', 'dist', 'index.html'), 'utf8').match(/"([^"]*index-[^"]*\.js)"/) ?? [])[1] ?? '';
  check(served === local && served !== '', `webdist refreshed (${served})`);

    const sfuA = await startSfu('a', dbDir, 'Qord HQ');
  const base = sfuA.base;
  let sfuB: Sfu | null = null;
  let owner: Page | null = null;
  let mika: Page | null = null;
  const bots: ChildProcess[] = [];
  console.log(`  ..  server A on ${base}`);

  try {
    // --- 1. fresh-install setup card, then claim the owner through it.
    owner = await openPage(base, `${base}/`, 'owner');
    await pollPage(owner.ws, `document.querySelector('input[placeholder="boot_…"]') !== null`, 'setup card', 15_000);
    await screenshot(owner.ws, '02-login-setup-card.png');

    await owner.ws.evaluate(evalInput('input[placeholder="alice"]', 'opa'));
    await owner.ws.evaluate(evalInput('input[placeholder="boot_…"]', sfuA.boot));
    await owner.ws.evaluate(evalClick('claim owner account'));
    await pollPage(owner.ws, `document.querySelector('.voice-channel') !== null`, 'chat as owner', 15_000);
    check(true, 'owner claimed through the setup card');

    // --- 2. wire accounts: the owner's control socket + two bots.
    const ownerSes = await owner.ws.evaluate(
      `Object.keys(localStorage).find((k) => k.endsWith('.session')) && localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('.session')))`) as string;
    check(typeof ownerSes === 'string' && ownerSes.startsWith('ses_'), 'owner session read from the scoped store');
    const ownerCtl = await openControl(base, 'general', 'opa', ownerSes);
    ownerCtl.send('INVITE_MINT room=general uses=25');
    const invite = value(await ownerCtl.expect(/^INVITE /), 'token');
    ownerCtl.send('BOT_MINT name=stagecraft room=vc:general');
    const botVc = value(await ownerCtl.expect(/^BOT /), 'token');
    ownerCtl.send('BOT_MINT name=jukebox room=general');
    const botGenLine = await ownerCtl.expect(/^BOT /);
    const botGen = value(botGenLine, 'token');
    check(invite.startsWith('inv_') && botVc.startsWith('bot_') && botGen.startsWith('bot_'),
      'member invite + two bot tokens minted');

    // --- 3. the second member is a REAL BROWSER (mika, chrome B): the
    // voice panel only tiles video-kind publications, and bots are
    // voice-only — a remote camera tile needs a second fake-media chrome.
    const mika = await openPage(base, `${base}/`, 'mika');
    await pollPage(mika.ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`, 'mika login', 15_000);
    await mika.ws.evaluate(evalInput('input[placeholder="alice"]', 'mika'));
    await mika.ws.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', invite));
    await mika.ws.evaluate(evalClick('claim invite & join'));
    await pollPage(mika.ws, `document.querySelector('.voice-channel') !== null`, 'mika in chat', 15_000);
    check(true, 'mika claimed an invite in her own browser');

    // --- 3b. bots publishing (stagecraft into the voice room for the
    // participant list + speaking ring, jukebox into general for VOD).
    const botLog = (tag: string) => fs.openSync(`/tmp/qord-guide-${tag}.log`, 'a');
    bots.push(spawn('node', [BOT_CJS, wsUrlFor(base), botVc, '--mixed', '--room', 'vc:general'],
      { stdio: ['ignore', botLog('vc'), botLog('vc')], detached: true }));
    bots.push(spawn('node', [BOT_CJS, wsUrlFor(base), botGen, '--mixed'],
      { stdio: ['ignore', botLog('gen'), botLog('gen')], detached: true }));
    await sleep(4000);

    // --- 4. voice: both members join; mika's camera gives opa a real
    // remote tile with HUD, rung picker and pin badge; stagecraft lights
    // the participant speaking ring. The voice li responds to Enter
    // (onkeydown → toggleVoice) — a dispatched keydown reaches the handler
    // even where the delegated synthetic click did not.
    const pressVoiceEnter = (page: Page) => page.ws.evaluate(
      `document.querySelector('li.voice-channel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true`);
    const joinVoice = async (page: Page, label: string): Promise<void> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        await pressVoiceEnter(page);
        try {
          await pollPage(page.ws, `document.querySelector('.voice[data-status="joined"]') !== null`, `${label} voice join`, 15_000);
          return;
        } catch (e) {
          if (attempt === 1) throw e;
          console.log(`  ..  ${label} voice join retry`);
        }
      }
    };
    await joinVoice(owner, 'opa');
    await joinVoice(mika, 'mika');
    await owner.ws.evaluate(evalClick('camera on'));
    await pollPage(owner.ws,
      `[...document.querySelectorAll('.hud')].some((h) => h.textContent.includes('local preview'))`,
      'self preview', 15_000);

    await mika.ws.evaluate(evalClick('camera on'));
    await pollPage(owner.ws,
      `[...document.querySelectorAll('.tile .hud')].some((h) => h.textContent.includes('mika'))`,
      'mika tile for opa', 25_000);
    await pollPage(owner.ws,
      `[...document.querySelectorAll('.participants li')].some((p) => p.textContent.includes('stagecraft'))`,
      'stagecraft participant', 15_000);
    await sleep(2500); // kbps/loss numbers settle, ring lights
    await screenshot(owner.ws, '12-voice-remote-tile.png');

    await owner.ws.evaluate(`[...document.querySelectorAll('.rungs button')].find((b) => b.textContent.trim() === '160×120')?.click(); true`);
    await pollPage(owner.ws,
      `[...document.querySelectorAll('.hud .cause')].some((c) => c.textContent.includes('pinned'))`,
      'pinned badge', 10_000);
    await screenshot(owner.ws, '14-video-badge-pinned.png');
    await screenshot(mika.ws, '13-video-two-members.png');

    await owner.ws.evaluate(evalClick('survival mode'));
    await pollPage(owner.ws, `document.querySelector('.survival-tag') !== null`, 'survival tag', 10_000);
    await screenshot(owner.ws, '15-survival-mode.png');
    await owner.ws.evaluate(evalClick('survival mode')); // back off

    // screenshare (headless surface via auto-select; skipped if refused).
    try {
      await owner.ws.evaluate(evalClick('share screen'));
      await pollPage(owner.ws, `document.querySelector('.tile.screen') !== null`, 'screen tile', 12_000);
      await sleep(1200);
      await screenshot(owner.ws, '16-screenshare.png');
      await owner.ws.evaluate(evalClick('stop sharing'));
    } catch {
      console.log('  ..  screenshare unavailable headless — skipped');
    }

    // --- 5. chat: messages from both members, reactions via the real UI,
    // search.
    await owner.ws.evaluate(evalInputSend('input[placeholder^="message #"]', 'welcome to qord — built for bad internet'));
    await mika.ws.evaluate(evalInputSend('input[placeholder^="message #"]', 'quarterfinal highlights are up — the loss was brutal'));
    await mika.ws.evaluate(evalInputSend('input[placeholder^="message #"]', 'ping me when the vod lands'));
    await sleep(1200);
    // React to opa's message from mika's view: the quick-reaction buttons
    // sit in the DOM per message (hover-revealed by CSS, still clickable).
    await mika.ws.evaluate(`
      (() => {
        const li = [...document.querySelectorAll('.messages li')].find((m) => m.textContent.includes('welcome to qord'));
        if (!li) return false;
        const buttons = li.querySelectorAll('.quick-reactions button');
        buttons[0]?.click();
        buttons[1]?.click();
        return buttons.length;
      })()`);
    await sleep(1000);
    await screenshot(owner.ws, '05-chat-messages-reactions.png');

    await owner.ws.evaluate(evalInput('input[placeholder^="search #"]', 'quarterfinal'));
    await owner.ws.evaluate(`document.querySelector('form.search').requestSubmit(); true`);
    await pollPage(owner.ws, `document.querySelector('.search-results li') !== null`, 'search results', 10_000);
    await screenshot(owner.ws, '06-chat-search.png');
    await owner.ws.evaluate(evalClick('close'));

    // --- 6. recordings: standalone record of jukebox (sid 7) + a session.
    await owner.ws.evaluate(evalInput('input[aria-label="sid to record"]', '7'));
    await owner.ws.evaluate(evalClick('rec', true));
    await pollPage(owner.ws, `document.querySelector('.live-badge') !== null`, 'rec badge', 10_000);
    await sleep(6000);
    await owner.ws.evaluate(evalClick('stop', true));
    await pollPage(owner.ws, `document.querySelector('.live-badge') === null`, 'rec stopped', 10_000);
    await owner.ws.evaluate(evalClick('rec session', true));
    await sleep(7000);
    await owner.ws.evaluate(evalClick('stop session', true));
    await pollPage(owner.ws,
      `[...document.querySelectorAll('.recordings .row')].length >= 2`,
      'recording rows', 15_000);
    await sleep(1000);
    await screenshot(owner.ws, '17-recordings-panel.png');

    // player + clip cut/share.
    await owner.ws.evaluate(`[...document.querySelectorAll('.recordings ul > li > button.row:not(.session)')][0].click(); true`);
    await pollPage(owner.ws, `document.querySelector('.player canvas') !== null`, 'replay player', 10_000);
    await owner.ws.evaluate(evalClick('play', true));
    await sleep(2000);
    await screenshot(owner.ws, '18-recording-player.png');

    await owner.ws.evaluate(evalClick('cut clip'));
    // Chunk stamps are the PUBLISHER's clock (bot stream-uptime) — stamp
    // time 0 is empty for a bot that has been up a while. Cut the LAST 5 s
    // of the span: the end input's default IS the stamped duration.
    const durMs = await owner.ws.evaluate(
      `Number(document.querySelector('.player .clip label:nth-of-type(2) input').value)`) as number;
    await owner.ws.evaluate(evalInput('.player .clip label:nth-of-type(1) input', String(Math.max(0, durMs - 5000))));
    await owner.ws.evaluate(evalInput('.player .clip label:nth-of-type(2) input', String(durMs)));
    await owner.ws.evaluate(evalClick('cut & share'));
    try {
      await pollPage(owner.ws, `document.querySelector('.player .clip a.share') !== null`, 'clip share link', 25_000);
    } catch (e) {
      console.log('CLIP AREA:', await owner.ws.evaluate(
        `document.querySelector('.player .clip')?.textContent?.slice(0, 300) ?? 'no .clip element'`));
      throw e;
    }
    const clipHref = await owner.ws.evaluate(`document.querySelector('.player .clip a.share').getAttribute('href')`) as string;
    // The href is a FULL URL (origin + /c/<id>) — the pathname is what the
    // chat scanner matches and what /c navigation needs.
    const clipPath = new URL(clipHref).pathname;
    await screenshot(owner.ws, '19-clip-cut-share.png');
    check(clipPath.startsWith('/c/'), `clip shared at ${clipPath}`);

    // watch together.
    await owner.ws.evaluate(evalClick('watch together'));
    await pollPage(owner.ws, `document.querySelector('.watchstage') !== null`, 'watch stage', 15_000);
    await sleep(2500);
    await screenshot(owner.ws, '22-watch-stage.png');
    await owner.ws.evaluate(evalClick('end watch'));

    // session player.
    await owner.ws.evaluate(`document.querySelector('button.row.session').click(); true`);
    await pollPage(owner.ws, `document.querySelector('.close[onclick], .sessionplayer') !== null`, 'session player', 10_000);
    await sleep(1500);
    await screenshot(owner.ws, '21-session-player.png');

    // --- 7. clip embed in chat + the /c page.
    await mika.ws.evaluate(evalInputSend('input[placeholder^="message #"]', `clip of it: ${base}${clipPath}`));
    await pollPage(owner.ws, `document.body.textContent.includes('clip of it')`, 'clip message delivered', 12_000);
    try {
      await pollPage(owner.ws, `document.querySelector('.clipcard') !== null`, 'clip card', 12_000);
    } catch (e) {
      console.log('LAST MSGS:', await owner.ws.evaluate(
        `[...document.querySelectorAll('.messages li')].slice(-2).map((li) => li.textContent.slice(0, 160))`));
      throw e;
    }
    await sleep(1200);
    await screenshot(owner.ws, '07-chat-clip-card.png');

    // The /c page runs in mika's tab — the owner tab never leaves the chat
    // (member-list backfill after a return navigation is lossy; finding).
    await navigate(mika, `${base}${clipPath}`);
    await pollPage(mika.ws, `document.querySelector('canvas') !== null`, 'clip page', 12_000);
    await mika.ws.evaluate(evalClick('play', true));
    await sleep(2000);
    await screenshot(mika.ws, '20-clip-page.png');

    // --- 8. editor: create the edit via the same HTTP POST the UI's
    // "edit" button makes (window.open from a synthetic click would be
    // popup-blocked), then navigate the tab to /edit/<id>.
    const recLine = await ownerCtl.expect(/^RECORDING rec=/);
    const recId = value(recLine, 'rec');
    const editRes = await fetch(
      `${base}/edits?token=${encodeURIComponent(ownerSes)}&room=general&title=${encodeURIComponent('guide edit')}`,
      { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          lanes: { video: 1, audio: 1 },
          segments: [{ lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: Number(recId) }, fromUs: 0, toUs: 600_000_000, startUs: 0 }],
        }) });
    const minted = (await editRes.json()) as { id?: number };
    check(editRes.ok && !!minted.id, `edit created: ${minted.id}`);
    await navigate(mika, `${base}/edit/${minted.id}`);
    await pollPage(mika.ws, `document.querySelector('canvas') !== null`, 'editor canvas', 25_000);
    await sleep(4000); // filmstrip thumbnails decode
    await screenshot(mika.ws, '23-editor-timeline.png');
    const editorId = String(minted.id);

    const shareRes = await fetch(`${base}/edits/${editorId}/share?token=${encodeURIComponent(ownerSes)}`, { method: 'POST' });
    const shareBody = (await shareRes.json()) as { share?: string };
    check(shareRes.ok && !!shareBody.share, `edit share minted: ${shareBody.share}`);
    await navigate(mika, `${base}/e/${shareBody.share}`);
    await pollPage(mika.ws, `document.querySelector('canvas') !== null`, 'edit share page', 15_000);
    await sleep(2500);
    await screenshot(mika.ws, '24-edit-share-replay.png');

    // --- 9. moderation, from the MODERATOR's chair: ROLE_SET promotes
    // mika (owner-only, never-self), and her tab's navigation back from the
    // share page builds a fresh session whose IDENT carries role=moderator.
    // Her member list is a first-join backfill — complete, with moderator
    // actions on every row but her own.
    const mikaMsg = await ownerCtl.expect(/MSG .*quarterfinal/);
    const mikaUid = value(mikaMsg, 'user');
    check(!!mikaUid, `mika's account id from the MSG relay: ${mikaUid}`);
    ownerCtl.send(`ROLE_SET user=${mikaUid} role=moderator`);
    await ownerCtl.expect(/^ROLE /);
    const botUid = value(botGenLine, 'id');
    await navigate(mika, `${base}/`);
    await pollPage(mika.ws, `document.querySelector('.voice-channel') !== null`, 'mika back in chat', 20_000);
    try {
      await pollPage(mika.ws,
        `[...document.querySelectorAll('.members li')].some((li) => li.textContent.includes('jukebox'))`,
        'mika member list complete', 20_000);
    } catch (e) {
      console.log('MIKA WIRE:', await mika.ws.evaluate(
        `JSON.stringify((window.__wslog ?? []).filter((l) => /^(MEMBERS|JOINED|LEFT|OK|IDENT|PUBS)/.test(l)))`));
      throw e;
    }
    await mika.ws.evaluate(`document.querySelector('button[title^="moderate opa"]')?.click(); true`);
    await pollPage(mika.ws, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'kick')`, 'member actions', 8000);
    await screenshot(mika.ws, '27-member-actions.png');
    await mika.ws.evaluate(`document.querySelector('button[title^="moderate opa"]')?.click(); true`);

    // The owner bans the bot over the wire (uid straight from the mint
    // reply); the member-actions menu with the same powers is shot 27.
    const jukeboxUid = value(botGenLine, 'id');
    ownerCtl.send(`BAN room=general user=${jukeboxUid} reason=guide screenshot`);
    await ownerCtl.expect(/^BANNED|^OK/);
    await owner.ws.evaluate(evalClick('bans (mod)'));
    await pollPage(owner.ws, `[...document.querySelectorAll('.banlist li')].length > 0`, 'ban row', 10_000);
    await screenshot(owner.ws, '28-ban-list.png');
    ownerCtl.send(`UNBAN room=general user=${jukeboxUid}`);
    await ownerCtl.expect(/^OK/);
    await owner.ws.evaluate(evalClick('bans (mod)'));

    await owner.ws.evaluate(evalClick('invites (admin)'));
    await pollPage(owner.ws, `document.querySelector('.invites ul li') !== null`, 'invite row', 10_000);
    await screenshot(owner.ws, '29-invites-panel.png');
    await owner.ws.evaluate(evalClick('invites (admin)'));

    await owner.ws.evaluate(evalClick('channel settings'));
    await pollPage(owner.ws,
      `[...document.querySelectorAll('details')].some((d) => d.open && d.textContent.includes('channel settings'))`,
      'channel settings open', 8000);
    await screenshot(owner.ws, '30-channel-settings.png');
    await owner.ws.evaluate(evalClick('channel settings'));

    await owner.ws.evaluate(evalClick('audit trail'));
    await sleep(600); // opening auto-queries
    await owner.ws.evaluate(evalClick('query', true));
    try {
      await pollPage(owner.ws,
        `[...document.querySelectorAll('.audit li')].length > 0`,
        'audit rows', 10_000);
    } catch (e) {
      console.log('AUDIT AREA:', await owner.ws.evaluate(
        `document.querySelector('.audit')?.textContent?.replace(/\\s+/g, ' ')?.slice(0, 220) ?? 'no .audit'`));
      throw e;
    }
    await screenshot(owner.ws, '31-audit-trail.png');

    // --- 10. login states: classic form, server switcher, foreign join.
    // Make general discoverable so the logged-out channel browser lists it.
    ownerCtl.send(Verbs.channelUpdate('general', { discoverable: true }));
    await ownerCtl.expect(/^OK/);
    // Revoke the owner session over the wire AND clear the client copy, then
    // reload: the login page settles (nothing left to auto-resume) instead of
    // racing the stored-session resume back into the chat.
    ownerCtl.send(`SESSION_REVOKE token=${ownerSes}`);
    await ownerCtl.expect(/^OK/);
    await owner.ws.evaluate(
      `Object.keys(localStorage).filter((k) => k.endsWith('.session')).forEach((k) => localStorage.removeItem(k)); location.reload(); true`);
    await pollPage(owner.ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`, 'classic login', 12_000);
    await screenshot(owner.ws, '01-login-classic.png');

    // The channel browser lives on the login screen (browse before sign-in).
    for (let attempt = 0; attempt < 3; attempt++) {
      await owner.ws.evaluate(evalClick('browse channels'));
      try {
        await pollPage(owner.ws,
          `[...document.querySelectorAll('.browser li button')].length > 0`,
          'channel browser open', 6000);
        break;
      } catch {
        // an auto-resume can race back into the chat — log out again.
        console.log('  ..  channel browser retry (re-login first)');
        await owner.ws.evaluate(evalClick('log out', true));
        await pollPage(owner.ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`, 'classic login again', 12_000);
      }
    }
    await screenshot(owner.ws, '04-channel-browser.png');
    await owner.ws.evaluate(evalClick('browse channels'));

    await owner.ws.evaluate(evalClick('servers (1)'));
    await sleep(400);
    await owner.ws.evaluate(evalClick('+ add server'));
    try {
      await pollPage(owner.ws, `document.querySelector('input[placeholder*="join link"]') !== null`, 'add server input', 8000);
    } catch (e) {
      console.log('LOGIN BUTTONS:', await owner.ws.evaluate(
        `JSON.stringify([...document.querySelectorAll('button, a')].map((b) => b.textContent.trim()).filter(Boolean))`));
      throw e;
    }
    await screenshot(owner.ws, '32-server-switcher.png');

    sfuB = await startSfu('b', dbDir, 'Beta Hub');
    console.log(`  ..  server B on ${sfuB.base}`);
    const bStore = memoryStore();
    await new AuthFlow(bStore, webSocketFactory, wsUrlFor(sfuB.base)).claim(sfuB.boot, 'owner', 'general');
    const bCtl = await openControl(sfuB.base, 'general', 'owner', bStore.get('qord.session')!);
    bCtl.send('INVITE_MINT room=general uses=1');
    const inviteB = value(await bCtl.expect(/^INVITE /), 'token');
    await navigate(owner, `${base}/?join=${encodeURIComponent(`${sfuB.base}/join/${inviteB}`)}`);
    await pollPage(owner.ws, `document.body.textContent.includes('Beta Hub')`, 'foreign join dialog', 15_000);
    await sleep(1500); // manifest + methods land
    await screenshot(owner.ws, '33-foreign-join.png');
  } finally {
    for (const bot of bots) killTree(bot);
    killTree(sfuB?.proc ?? null);
    killTree(sfuA.proc);
    for (const page of [owner, mika]) {
      if (page) {
        killTree(page.chrome);
        page.ws.close();
      }
    }
  }

  console.log(failures === 0 ? 'GUIDE TOUR GREEN' : `GUIDE TOUR: ${failures} FAILURES`);
  return failures;
}

declare const process: {
  exit(code?: number): never;
  env: Record<string, string | undefined>;
};
void main().then((code) => process.exit(code));
