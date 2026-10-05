// Uploads live gate (chat-uploads_20261005 phase 4): ONE real SFU on a
// fresh database serving the FRESH web dist, one real Chrome uploading
// through the CLIENT's own attach path (DataTransfer-injected file), a
// second Chrome verifying the cross-member inline embed. Byte-identical
// round trip through the sessionless /u endpoint, then the admin DELETE
// kills the link.
//
//   pnpm --filter @qord/gate uploads
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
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
const SHOT_DIR = '/tmp/qord-uploads';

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
          QORD_DB: process.env.QORD_DB_PROVIDER && process.env.QORD_DB_PROVIDER !== 'sqlite'
            ? process.env.QORD_DB!
            : path.join(dir, 'gate.db'),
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

function httpGetBuffer(url: string): Promise<{ status: number; body: Buffer; type: string }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c as Buffer));
      res.on('end', () => resolve({
        status: res.statusCode ?? 0,
        body: Buffer.concat(chunks),
        type: res.headers['content-type'] ?? '',
      }));
    }).on('error', reject);
  });
}

// ------------------------------------------------------- CDP plumbing (fresh-setup driver)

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

function evalInput(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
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
      const targets = JSON.parse(await new Promise<string>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${debugPort}/json/list`, (res) => {
          let d = '';
          res.on('data', (c) => (d += c));
          res.on('end', () => resolve(d));
        });
        req.on('error', reject);
        req.end();
      })) as CdpTarget[];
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
      // context not up yet — retry
    }
    if (Date.now() > readyDeadline) throw new Error('page never reached readyState complete');
    await new Promise((r) => setTimeout(r, 250));
  }
  return { chrome, ws };
}

// ------------------------------------------------------------------ main

async function main(): Promise<number> {
  console.log('Uploads live gate (real SFU + real Chrome)');
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  let sfu: Instance | null = null;
  const pages: { chrome: ChildProcess; ws: CdpWs }[] = [];
  try {
    // Build the server, refresh the served client (stale-bundle trap).
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    fs.cpSync(
      path.join(REPO, 'apps', 'web', 'dist'),
      path.join(REPO, 'server', 'Qord.Sfu', 'bin', 'Debug', 'net10.0', 'webdist'),
      { recursive: true },
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-upgate-'));
    sfu = await startSfu(dir);
    const base = sfu.base;
    const wsUrl = sfu.base.replace('http://', 'ws://') + '/ws';

    // Owner over the wire (admin: invite minting + DELETE authority).
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerId = awaitIdent(owner);
    await owner.connect();
    check((await ownerId) !== null, 'owner claimed + joined over the wire');
    const mintInvite = (): Promise<string | null> => {
      const done = new Promise<string | null>((resolve) => {
        const handler = (ev: ServerEvent) => {
          if (ev.kind === 'invite' && ev.room === 'general') {
            owner.events.remove(handler);
            resolve(ev.token);
          }
        };
        owner.events.add(handler);
        setTimeout(() => resolve(null), 6000);
      });
      owner.send(Verbs.inviteMint('general', 9));
      return done;
    };
    const kimInvite = await mintInvite();
    check(kimInvite !== null && kimInvite.startsWith('inv_'), `kim's invite minted`);

    // --- kim in real Chrome: login → #general → attach a REAL file through
    // the client's own attach path (DataTransfer-injected file input).
    const bytes = crypto.randomBytes(1024);
    const bytesHex = Buffer.from(bytes).toString('hex');
    const debugPort = await freePort();
    const kim = await openPage(debugPort, base);
    pages.push(kim);
    const ws = kim.ws;
    await pollPage(ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`,
      'classic login form', 15_000);
    await ws.evaluate(evalInput('input[placeholder="alice"]', 'kim'));
    await ws.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', kimInvite!));
    await ws.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws, `document.querySelector('.composer') !== null`, 'kim lands in #general', 15_000);
    check(true, 'kim claimed the invite through the login form');

    const injected = await ws.evaluate(`(() => {
      const hex = ${JSON.stringify(bytesHex)};
      const bytes = new Uint8Array(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));
      const file = new File([bytes], 'gate shot.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('.attach-input');
      if (!input) return 'no input';
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return 'injected';
    })()`);
    check(injected === 'injected', `file injected through the client attach path (${injected})`);

    // The client posts the /u link as a normal message.
    let linkText: string;
    try {
      linkText = await pollPage(ws, `(() => {
        const items = [...document.querySelectorAll('.messages .text')];
        const link = items.find((el) => el.textContent && el.textContent.startsWith('/u/'));
        return link ? link.textContent : false;
      })()`, 'the /u link auto-posts', 15_000) as string;
    } catch (e) {
      const dump = await ws.evaluate(`(async () => {
        const session = localStorage.getItem('qord.' + location.origin + '.session') || '';
        const bytes = new Uint8Array([1, 2, 3]);
        const res = await fetch('/rooms/general/uploads?token=' + encodeURIComponent(session) +
          '&filename=probe.png&content_type=image/png', { method: 'POST', body: bytes });
        const text = await res.text();
        return JSON.stringify({
          status: document.querySelector('.status') ? document.querySelector('.status').textContent : null,
          probe: res.status + ' ' + text.slice(0, 120),
          errs: (window.__errs || []).slice(0, 3),
        });
      })()`);
      console.log(`  ..  debug dump: ${dump}`);
      throw e;
    }
    const shareId = /\/u\/([0-9A-HJKMNP-TV-Z]{8})\//.exec(linkText)?.[1] ?? '';
    check(shareId !== '', `the link carries a Crockford share id (${linkText})`);

    // The inline image card renders for the uploader…
    await pollPage(ws, `document.querySelector('.upload-image img') !== null`,
      'inline image card renders', 10_000);
    check(true, 'the uploader sees the inline image card');
    await screenshot(ws, `${SHOT_DIR}/1-inline-image.png`);

    // …and the bytes round trip byte-identical through the sessionless
    // endpoint, content type verbatim.
    const served = await httpGetBuffer(`${base}/u/${shareId}/${encodeURIComponent('gate shot.png')}`);
    check(served.status === 200, `sessionless GET serves (${served.status})`);
    check(served.type === 'image/png', `content type verbatim (${served.type})`);
    check(served.body.equals(bytes), 'bytes round trip byte-identical');

    // --- A second browser (kim2) sees the same embed cross-member.
    const debugPort2 = await freePort();
    const kim2 = await openPage(debugPort2, base);
    pages.push(kim2);
    const ws2 = kim2.ws;
    const kim2Invite = await mintInvite();
    await pollPage(ws2, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`,
      'second login form', 15_000);
    await ws2.evaluate(evalInput('input[placeholder="alice"]', 'kim2'));
    await ws2.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', kim2Invite!));
    await ws2.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws2, `document.querySelector('.composer') !== null`, 'kim2 lands in #general', 15_000);
    // Backfill replays kim's message → the embed renders cross-member.
    await pollPage(ws2, `document.querySelector('.upload-image img') !== null`,
      'cross-member inline image', 15_000);
    check(true, 'the second member sees the inline image (from history backfill)');
    await screenshot(ws2, `${SHOT_DIR}/2-cross-member.png`);

    // --- The owner (admin over the wire) DELETEs; the link dies.
    const del = await new Promise<number>((resolve) => {
      const req = http.request(`${base}/uploads/${shareId}?token=${ownerIdentity.session}`, { method: 'DELETE' },
        (res) => resolve(res.statusCode ?? 0));
      req.on('error', () => resolve(0));
      req.end();
    });
    check(del === 200, `admin DELETE over HTTP (${del})`);
    const gone = await httpGetBuffer(`${base}/u/${shareId}/${encodeURIComponent('gate shot.png')}`);
    check(gone.status === 404, `the link dies with the delete (${gone.status})`);

    for (const c of [owner]) {
      try { await c.close(); } catch { /* best effort */ }
    }
    console.log(failures === 0 ? 'UPLOADS GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    for (const p of pages) {
      killTree(p.chrome);
      p.ws.close();
    }
    if (sfu) killTree(sfu.proc);
    await new Promise((r) => setTimeout(r, 400));
  }
}

declare const process: {
  exit(code?: number): never;
  argv: string[];
  env: Record<string, string | undefined>;
};
void main().then((code) => process.exit(code));
