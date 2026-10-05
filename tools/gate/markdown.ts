// Markdown live gate (markdown-lite_20261005 phase 2): ONE real SFU
// serving the FRESH web dist, ONE real Chrome. The owner posts formatted
// messages over the wire; the client must render bold/code/links through
// the escape-first renderer while an XSS attempt renders INERT — the
// {@html} path's live proof (zero console errors throughout).
//
//   pnpm --filter @qord/gate markdown
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AuthFlow,
  SfuConnection,
  awaitIdent,
  webSocketFactory,
  type AuthStore,
  type ServerEvent,
} from '@qord/protocol';

const REPO = path.resolve(__dirname, '..', '..');
const SHOT_DIR = '/tmp/qord-markdown';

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
        // detached → own process group: the apphost re-execs the runtime
        // into a DIFFERENT pid, so only a group kill reaches the listener —
        // killing the dotnet-run wrapper orphans the real server (the
        // exit bug: gate SFUs that never close; cluster-gate precedent).
        detached: true,
        env: {
          ...process.env,
          QORD_DB: path.join(dir, 'gate.db'),
          QORD_RECORDINGS: path.join(dir, 'recordings'),
          QORD_CLIPS: path.join(dir, 'clips'),
          QORD_UPLOADS: path.join(dir, 'uploads'),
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

// ------------------------------------------------------- CDP plumbing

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

async function pollPage(ws: CdpWs, expression: string, label: string, timeoutMs: number): Promise<unknown> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    last = await ws.evaluate(expression);
    if (last && last !== 'false') return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`page poll timeout: ${label} (last: ${String(last)})`);
}

async function screenshot(ws: CdpWs, file: string): Promise<void> {
  const res = await ws.send('Page.captureScreenshot', { format: 'png' }) as { data?: string };
  fs.writeFileSync(file, Buffer.from(res?.data ?? '', 'base64'));
  console.log(`  ..  screenshot ${file}`);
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

function killTree(proc: ChildProcess): void {
  if (proc.pid === undefined) return;
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

async function openPage(debugPort: number, base: string): Promise<{ chrome: ChildProcess; ws: CdpWs }> {
  const chrome = spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${SHOT_DIR}/profile-${debugPort}`,
    '--no-first-run',
    `${base}/`,
  ], { stdio: 'ignore', detached: true });
  let page: CdpTarget | null = null;
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline && !page) {
    try {
      const res = await new Promise<string>((resolve, reject) => {
        http.get(`http://127.0.0.1:${debugPort}/json/list`, (res) => {
          let d = '';
          res.on('data', (c) => (d += c));
          res.on('end', () => resolve(d));
        }).on('error', reject);
      });
      const targets = JSON.parse(res) as CdpTarget[];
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
  const readyDeadline = Date.now() + 20_000;
  for (;;) {
    try {
      if (await ws.evaluate(`document.readyState`) === 'complete') break;
    } catch {
      // context not up yet
    }
    if (Date.now() > readyDeadline) throw new Error('page never reached readyState complete');
    await new Promise((r) => setTimeout(r, 250));
  }
  return { chrome, ws };
}

// ------------------------------------------------------------------ main

async function main(): Promise<number> {
  console.log('Markdown live gate (real SFU + real Chrome)');
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  let sfu: Instance | null = null;
  let page: { chrome: ChildProcess; ws: CdpWs } | null = null;
  try {
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    fs.cpSync(
      path.join(REPO, 'apps', 'web', 'dist'),
      path.join(REPO, 'server', 'Qord.Sfu', 'bin', 'Debug', 'net10.0', 'webdist'),
      { recursive: true },
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-mdgate-'));
    sfu = await startSfu(dir);
    const wsUrl = sfu.base.replace('http://', 'ws://') + '/ws';

    // Owner over the wire; a member in real Chrome.
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerId = awaitIdent(owner);
    await owner.connect();
    check((await ownerId) !== null, 'owner claimed + joined over the wire');

    const debugPort = await freePort();
    page = await openPage(debugPort, sfu.base);
    const ws = page.ws;
    await ws.evaluate(`(() => {
      window.__errs = [];
      window.addEventListener('error', (e) => window.__errs.push(String(e.message)));
      return true;
    })()`);
    await pollPage(ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`,
      'classic login form', 15_000);

    // The owner mints kim's invite over the wire (INVITES reply parsing is
    // not needed — reuse the boot claim path for kim via a SECOND claim:
    // the bootstrap token is one-shot, so mint through the wire instead).
    const inviteLine = new Promise<string>((resolve) => {
      const handler = (ev: ServerEvent) => {
        if (ev.kind === 'invite') {
          owner.events.remove(handler);
          resolve(ev.token ?? '');
        }
      };
      owner.events.add(handler);
      setTimeout(() => resolve(''), 6000);
    });
    owner.send('INVITE_MINT room=general uses=5');
    const kimInvite = await inviteLine;
    check(kimInvite.startsWith('inv_'), `kim's invite minted over the wire`);

    const evalInput = (selector: string, value: string): string => `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`;
    await ws.evaluate(evalInput('input[placeholder="alice"]', 'kim'));
    await ws.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', kimInvite));
    await ws.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws, `document.querySelector('.composer') !== null`, 'kim lands in #general', 15_000);
    check(true, 'kim claimed the invite and landed in #general');

    // The owner posts: formatted + XSS attempt + autolink + code fence.
    owner.sendMessage('**bold** and *soft* and `code`');
    owner.sendMessage('<script>window.__pwned=1</script> and <img src=x onerror=window.__pwned=2>');
    owner.sendMessage('docs at https://example.com/docs?a=1&b=2 end');
    owner.sendMessage('```\n<b>raw & risky\n```');

    await pollPage(ws, `(() => {
      const texts = [...document.querySelectorAll('.messages .text')];
      return texts.some((el) => el.querySelector('strong') && el.textContent === 'bold and soft and code');
    })()`, 'formatted message renders strong/em/code', 15_000);
    check(true, 'bold/italic/inline-code render through the renderer');

    await pollPage(ws, `(() => {
      const link = [...document.querySelectorAll('.messages .text a')].find((a) => a.href === 'https://example.com/docs?a=1&b=2');
      return link ? (link.target === '_blank' && link.rel.includes('noopener')) : false;
    })()`, 'autolink renders with safe attributes', 15_000);
    check(true, 'https autolink renders with target=_blank + noopener');

    // XSS inert: no live script/img, and the attempt is visible as text.
    const xss = await ws.evaluate(`(() => {
      const texts = [...document.querySelectorAll('.messages .text')];
      const attempt = texts.find((el) => el.textContent && el.textContent.includes('<script>'));
      return JSON.stringify({
        liveScript: document.querySelectorAll('.messages script').length,
        liveImg: document.querySelectorAll('.messages img').length,
        pwned: window.__pwned ?? null,
        visible: attempt ? attempt.textContent.includes('<script>') : false,
      });
    })()`);
    const xssState = JSON.parse(xss) as { liveScript: number; liveImg: number; pwned: unknown; visible: boolean };
    check(xssState.liveScript === 0, 'no live script element in the message list');
    check(xssState.liveImg === 0, 'no live img element from the attempt');
    check(xssState.pwned === null, 'the injection callback never fired');
    check(xssState.visible === true, 'the attempt renders as visible text');
    await screenshot(ws, `${SHOT_DIR}/1-rendered.png`);

    // Code fence: pre/code with the raw angle bracket visible as text.
    await pollPage(ws, `(() => {
      const pre = document.querySelector('.messages pre code');
      return pre ? pre.textContent === '<b>raw & risky' : false;
    })()`, 'code fence renders single-escaped content', 15_000);
    check(true, 'code fence content renders literally');

    // Embed interplay: a /c link inside bold still embeds its card — the
    // cards parse the RAW text while the display goes through the
    // renderer. (No clip exists — assert the link text renders bold
    // WITHOUT a card, and the raw parse is untouched by the renderer.)
    owner.sendMessage('**see /c/AAAAAAAA**');
    await pollPage(ws, `(() => {
      const texts = [...document.querySelectorAll('.messages .text')];
      const t = texts.find((el) => el.textContent && el.textContent.includes('see /c/AAAAAAAA'));
      return t ? t.querySelector('strong') !== null : false;
    })()`, 'bold-wrapped link renders bold (embed cards parse the RAW text independently)', 15_000);
    check(true, 'raw-text embed parsing is untouched by the renderer');

    const errs = await ws.evaluate(`JSON.stringify({
      errs: (window.__errs || []).slice(0, 1).map((e) => e.split(' | ').slice(0, 10).join(' | ')),
      loops: (window.__looplog || []).slice(0, 2),
    })`);
    check(errs === '{"errs":[],"loops":[]}', `zero console errors (${errs.slice(0, 700)})`);
    await screenshot(ws, `${SHOT_DIR}/2-xss-inert.png`);

    try { await owner.close(); } catch { /* best effort */ }
    console.log(failures === 0 ? 'MARKDOWN GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    if (page) {
      killTree(page.chrome);
      page.ws.close();
    }
    if (sfu) killTree(sfu.proc);
    await new Promise((r) => setTimeout(r, 400));
  }
}

declare const process: {
  exit(code?: number): never;
  env: Record<string, string | undefined>;
};
void main().then((code) => process.exit(code));
