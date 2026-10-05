// Notifications live gate (chat-notifications_20261005 phases 3+4): ONE
// real SFU on a fresh database serving the FRESH web dist, one real Chrome
// driving the client as `kim`, the owner posting over the wire from node.
// Proves the full stack: cross-channel ACTIVITY badges (plain + mention
// accent), the title prefix, the bell toggle, a hidden-tab mention
// notification (FakeNotification intercept — real OS surfaces stay the
// owner-run half), clear-on-activate, and no phantom unread from the AUTH
// backfill after a reload.
//
//   pnpm --filter @qord/gate notifications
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
const SHOT_DIR = '/tmp/qord-notifications';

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
  const wake = (ev: ServerEvent): void => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const mapped = waiters[i]!.pred(ev);
      if (mapped !== null && mapped !== undefined) {
        const w = waiters.splice(i, 1)[0]!;
        clearTimeout(w.timer);
        w.resolve(mapped);
      }
    }
  };
  conn.events.add(wake);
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

// ------------------------------------------------------------ CDP plumbing
// (fresh-setup gate's driver, verbatim where possible)

interface CdpTarget {
  url: string;
  type: string;
  webSocketDebuggerUrl: string;
}

function httpGet(url: string, method = 'GET'): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.end();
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

/** Page-side selectors. Sidebar li textContent carries Svelte whitespace
 * between the `#` glyph and the name — normalize before matching. */
const norm = "Array.from(l.childNodes).map((n) => n.textContent).join('').replace(/\\s+/g, ' ')";
const badgeOf = (channel: string): string => `(() => {
  const li = [...document.querySelectorAll('.channel-groups li')].find((l) => {
    const t = ${norm};
    return t.includes('# ${channel}');
  });
  if (!li) return null;
  const b = li.querySelector('.badge');
  return b ? { text: b.textContent.trim(), mention: b.classList.contains('mention') } : null;
})()`;

const clickChannel = (channel: string): string => `(() => {
  const li = [...document.querySelectorAll('.channel-groups li')].find((l) => {
    const t = ${norm};
    return t.includes('# ${channel}');
  });
  if (!li) return false;
  li.click();
  return true;
})()`;

// ------------------------------------------------------------------ main

async function main(): Promise<number> {
  console.log('Notifications live gate (real SFU + real Chrome)');
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  let sfu: Instance | null = null;
  let kimPage: { chrome: ChildProcess; ws: CdpWs } | null = null;
  try {
    // Build the server, then refresh the served client — the shell loads
    // webdist, so a stale copy would test an old bundle (v0.7 lesson).
    spawnSync('dotnet', ['build', path.join(REPO, 'server', 'Qord.Sfu'), '-v', 'q'], { stdio: 'ignore' });
    fs.cpSync(
      path.join(REPO, 'apps', 'web', 'dist'),
      path.join(REPO, 'server', 'Qord.Sfu', 'bin', 'Debug', 'net10.0', 'webdist'),
      { recursive: true },
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-notifgate-'));
    sfu = await startSfu(dir);
    const base = sfu.base;
    const wsUrl = base.replace('http://', 'ws://') + '/ws';

    // Owner over the wire: claims, joins general, creates #dev, mints kim's
    // invite. The browser only does what a member would.
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerBox = collector(owner);
    const ownerId = awaitIdent(owner);
    await owner.connect();
    check((await ownerId) !== null, 'owner claimed + joined over the wire');
    owner.send(Verbs.channelCreate('dev', 'text'));
    check(await ownerBox.next((ev) => (ev.kind === 'channel' && ev.name === 'dev' ? true : null)) !== null,
      '#dev created');
    const inviteDone = ownerBox.next((ev) => (ev.kind === 'invite' && ev.room === 'general' ? ev.token : null));
    owner.send(Verbs.inviteMint('general', 9));
    const kimInvite = await inviteDone;
    check(kimInvite !== null && kimInvite.startsWith('inv_'), `kim's invite minted (${kimInvite?.slice(0, 8)}…)`);
    if (kimInvite === null) throw new Error('no invite');

    // --- kim in real Chrome: classic login → #general.
    const debugPort = await freePort();
    kimPage = await openPage(debugPort, base);
    const ws = kimPage.ws;
    await ws.evaluate(`(() => {
      window.__errs = [];
      window.addEventListener('error', (e) => {
        if (window.__errs.length < 2) {
          window.__errs.push(String(e.message) + ' :: ' + String(e.error && e.error.stack ? e.error.stack.split('\\n').slice(0, 25).join(' | ') : ''));
        }
      });
      window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej: ' + String(e.reason)));
      return true;
    })()`);
    await pollPage(ws, `document.querySelector('input[placeholder="tok_… / inv_…"]') !== null`,
      'classic login form', 15_000);
    await ws.evaluate(evalInput('input[placeholder="alice"]', 'kim'));
    await ws.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', kimInvite));
    await ws.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws, `document.querySelector('.composer') !== null`, 'kim lands in #general', 15_000);
    check(true, 'kim claimed the invite through the login form');
    try {
      await pollPage(ws, `(() => {
        const lis = [...document.querySelectorAll('.channel-groups li')];
        return lis.some((l) => l.textContent && l.textContent.replace(/\\s+/g, ' ').includes('# dev'));
      })()`, 'sidebar lists #dev', 10_000);
    } catch (e) {
      const dump = await ws.evaluate(`(() => {
        const groups = document.querySelector('.channel-groups');
        return JSON.stringify({
          url: location.href,
          groups: groups ? groups.innerText.slice(0, 300) : null,
          lis: document.querySelectorAll('.channel-groups li').length,
          h2: document.querySelector('h2') ? document.querySelector('h2').textContent : null,
          errs: window.__errs || [],
          title: document.title,
        });
      })()`);
      console.log(`  ..  debug dump: ${dump}`);
      throw e;
    }

    // Give kim standing membership in #dev the product way: invites are the
    // only room-access mechanism, so her ACCOUNT consumes a dev invite —
    // session AUTH on a dev socket is refused (identity kept), then the
    // invite attaches the grant to the account (the documented recovery
    // flow). Without it the sidebar click would be refused server-side and
    // the switch silently stays put.
    const kimSession = await ws.evaluate(`localStorage.getItem(${JSON.stringify(`qord.${base}.session`)})`);
    check(typeof kimSession === 'string' && String(kimSession).startsWith('ses_'),
      "kim's session read from the origin-scoped store");
    const devInviteDone = ownerBox.next((ev) => (ev.kind === 'invite' && ev.room === 'dev' ? ev.token : null));
    owner.send(Verbs.inviteMint('dev', 9));
    const devInvite = await devInviteDone;
    check(devInvite !== null && devInvite.startsWith('inv_'), 'dev invite minted');
    if (typeof kimSession !== 'string' || devInvite === null) throw new Error('dev grant setup failed');
    const kimSock = await webSocketFactory(wsUrl);
    const sockLines: string[] = [];
    let sockNotify: (() => void) | null = null;
    kimSock.onLine((line: string) => {
      sockLines.push(line.trim());
      sockNotify?.();
      sockNotify = null;
    });
    const readSock = async (timeoutMs = 5000): Promise<string> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (sockLines.length > 0) return sockLines.shift()!;
        if (Date.now() > deadline) return '';
        await new Promise<void>((r) => (sockNotify = r));
      }
    };
    kimSock.send('JOIN dev');
    check((await readSock()) === 'OK', 'kim joins #dev namelessly');
    kimSock.send(`AUTH ${kimSession}`);
    check((await readSock()).startsWith('ERR'), 'session AUTH refused for missing dev membership');
    kimSock.send(`AUTH ${devInvite}`);
    check((await readSock()) === 'OK', 'the dev invite attaches the grant to her account');
    kimSock.close();

    // Kim switches to #dev: general goes badge-eligible.
    const clicked = await ws.evaluate(clickChannel('dev'));
    check(clicked === true, `click on #dev dispatched (${clicked})`);
    try {
      await pollPage(ws, `document.querySelector('h2') !== null && document.querySelector('h2').textContent.includes('dev')`,
        'kim sits in #dev', 10_000);
    } catch (e) {
      const dump = await ws.evaluate(`JSON.stringify({
        h2: document.querySelector('h2') ? document.querySelector('h2').textContent : null,
        lis: document.querySelectorAll('.channel-groups li').length,
        activeLi: [...document.querySelectorAll('.channel-groups li.active')].map((l) => l.textContent.replace(/\\s+/g, ' ')),
        errs: (window.__errs || []).slice(0, 2),
      })`);
      console.log(`  ..  debug dump: ${dump}`);
      throw e;
    }
    check(await ws.evaluate(`document.title`) === 'qord', `title starts clean (${await ws.evaluate('document.title')})`);

    // Plain message next door: the badge counts it via ACTIVITY. A node
    // probe on kim's session splits client-side vs server-side: the probe
    // reads the same ACTIVITY fanout the browser should.
    const probe = await webSocketFactory(wsUrl);
    const probeLines: string[] = [];
    let probeNotify: (() => void) | null = null;
    probe.onLine((line: string) => {
      probeLines.push(line.trim());
      probeNotify?.();
      probeNotify = null;
    });
    const readProbe = async (timeoutMs = 4000): Promise<string> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        if (probeLines.length > 0) return probeLines.shift()!;
        const waited = new Promise<void>((r) => {
          probeNotify = r;
        });
        // A line may have landed between the queue check and the wait
        // registration — re-check before blocking, or it hangs forever.
        if (probeLines.length > 0) {
          probeNotify = null;
          return probeLines.shift()!;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) return '';
        await Promise.race([waited, new Promise<void>((r) => setTimeout(r, remaining))]);
      }
    };
    probe.send('JOIN dev');
    await readProbe(); // OK
    probe.send(`AUTH ${kimSession}`);
    await readProbe(); // OK
    for (let i = 0; i < 6; i++) await readProbe(300); // drain backfill burst
    probe.send('NOOP'); // marker: the handshake is fully consumed
    await readProbe(600);

    owner.sendMessage('lunch?');
    const probeAct = await (async () => {
      for (;;) {
        const line = await readProbe(1500);
        if (line === '') return '(no ACTIVITY)';
        if (line.startsWith('ACTIVITY')) return line;
      }
    })();
    console.log(`  ..  probe saw: ${probeAct}`);
    check(probeAct.startsWith('ACTIVITY room=general'), `server fans ACTIVITY to kim's dev session (${probeAct})`);

    let plain: { text: string; mention: boolean };
    try {
      plain = await pollPage(ws, badgeOf('general'), 'plain-activity badge', 10_000) as { text: string; mention: boolean };
    } catch (e) {
      const dump = await ws.evaluate(`JSON.stringify({
        title: document.title,
        lis: document.querySelectorAll('.channel-groups li').length,
        h2: document.querySelector('h2') ? document.querySelector('h2').textContent : null,
        errs: (window.__errs || []).slice(0, 2),
      })`);
      console.log(`  ..  debug dump: ${dump}`);
      throw e;
    }
    check(plain.text === '1' && plain.mention === false, `plain ACTIVITY badge (text=${plain.text} mention=${plain.mention})`);
    check(await ws.evaluate(`document.title`) === '(1) qord', `title prefix (${await ws.evaluate('document.title')})`);
    await screenshot(ws, `${SHOT_DIR}/1-plain-badge.png`);

    // A mention: the badge switches to the mention accent. The badge is
    // already non-null from the plain step — poll for the MENTION state,
    // not mere presence (the previous badge would satisfy a presence poll).
    owner.sendMessage('hi @kim');
    const mention = await pollPage(ws,
      `(() => { const b = ${badgeOf('general')}; return b && b.mention ? b : false; })()`,
      'mention badge', 10_000) as { text: string; mention: boolean };
    check(mention.mention === true, `mention accent (text=${mention.text} mention=${mention.mention})`);
    check(await ws.evaluate(`document.title`) === '(2) qord', `title counts both (${await ws.evaluate('document.title')})`);
    await screenshot(ws, `${SHOT_DIR}/2-mention-badge.png`);

    // The bell: enable notifications (the page-side permission ask is
    // headless-untestable; the toggle + dispatch path are what we gate).
    await ws.evaluate(`document.querySelector('.bell').click()`);
    await pollPage(ws, `document.querySelector('.bell') !== null && document.querySelector('.bell').textContent.includes('🔔')`,
      'bell armed', 10_000);
    check(true, 'bell toggles to armed');

    // Intercept the Notification constructor: headless cannot grant real
    // permission; the dispatch path (condition + payload + click wiring)
    // is the code under test. Real OS surfaces = the owner-run half.
    await ws.evaluate(`(() => {
      window.__qnotify = [];
      class FakeNotification {
        constructor(title, opts) {
          window.__qnotify.push({ title, body: (opts && opts.body) || '' });
          this.onclick = null;
        }
        close() {}
        static get permission() { return 'granted'; }
        static requestPermission() { return Promise.resolve('granted'); }
      }
      window.Notification = FakeNotification;
      return true;
    })()`);

    // A background tab makes the app page hidden — the dispatch condition.
    const tabId = await ws.send('Target.createTarget', { url: 'about:blank' }) as { targetId?: string };
    await pollPage(ws, `document.hidden === true`, 'app page hidden behind a background tab', 15_000);
    check(true, 'background tab hides the app page');

    owner.sendMessage('hidden @kim ping');
    const notes = await pollPage(ws,
      `window.__qnotify.length >= 1 ? JSON.stringify(window.__qnotify) : false`,
      'hidden mention notification', 15_000) as string;
    const parsed = JSON.parse(notes) as { title: string; body: string }[];
    check(parsed.some((n) => n.title.includes('owner') && n.title.includes('#general')),
      `notification titles the sender + channel (${parsed[0]?.title})`);
    check(parsed.some((n) => n.body.includes('mentioned you')),
      `text-less ACTIVITY notification says mentioned you (${parsed[0]?.body})`);
    await screenshot(ws, `${SHOT_DIR}/3-hidden-notify.png`);

    // Clean up the background tab: the page is visible again.
    if (tabId?.targetId) await ws.send('Target.closeTarget', { targetId: tabId.targetId });
    await pollPage(ws, `document.hidden === false`, 'app page visible again', 15_000);

    // Activation clears the badge and the title.
    await ws.evaluate(clickChannel('general'));
    await pollPage(ws, `${badgeOf('general')} === null`, 'badge clears on activation', 10_000);
    check(await ws.evaluate(`document.title`) === 'qord', `title resets (${await ws.evaluate('document.title')})`);
    await screenshot(ws, `${SHOT_DIR}/4-cleared.png`);

    // Phantom-unread check: messages seen live do not re-count from the
    // AUTH backfill after a reload.
    owner.sendMessage('seen one');
    owner.sendMessage('seen two');
    await pollPage(ws, `(() => {
      const items = [...document.querySelectorAll('.messages .text')];
      return items.some((el) => el.textContent === 'seen two');
    })()`, 'live messages render', 10_000);
    check(await ws.evaluate(`${badgeOf('general')} === null`) === true, 'own-room live lines never badge');

    // Seed 60 more BEFORE the reload: the resume burst then covers only the
    // newest 50 of 65, so the burst's HISTORY_DONE carries remaining=1 and
    // the load-older control has a real older window to page.
    for (let i = 0; i < 60; i++) owner.sendMessage(`hist ${i}`);
    await pollPage(ws, `(() => {
      const items = [...document.querySelectorAll('.messages .text')];
      return items.some((el) => el.textContent === 'hist 59');
    })()`, 'fresh messages render', 15_000);

    await ws.evaluate(`location.reload()`);
    await new Promise((r) => setTimeout(r, 1200));
    await pollPage(ws, `document.querySelector('.composer') !== null`, 'session auto-resumes after reload', 20_000);
    await new Promise((r) => setTimeout(r, 800)); // let the backfill burst land
    check(await ws.evaluate(`${badgeOf('general')} === null`) === true, 'backfill replay never counts as unread');
    check(await ws.evaluate(`document.title`) === 'qord', 'title clean after reload');
    await screenshot(ws, `${SHOT_DIR}/5-after-reload.png`);

    // --- History pagination (history-pagination_20261005): the resume
    // burst covered the newest 50 of 65; "load older" must page the 15
    // behind it and then exhaust.
    await pollPage(ws, `(() => {
      const items = [...document.querySelectorAll('.messages .text')];
      return items.some((el) => el.textContent === 'hist 10');
    })()`, 'backfill window renders (hist 10 is the window edge)', 15_000);
    try {
      await pollPage(ws, `document.querySelector('.load-older') !== null`,
        'load-older control appears (honest remaining=1)', 10_000);
    } catch (e) {
      const dump = await ws.evaluate(`JSON.stringify({
        lis: document.querySelectorAll('.messages li').length,
        firstText: document.querySelector('.messages li .text') ? document.querySelector('.messages li .text').textContent : null,
        paneButtons: [...document.querySelectorAll('.pane button')].map((b) => b.textContent.trim()).slice(0, 10),
        errs: (window.__errs || []).slice(0, 2),
      })`);
      console.log(`  ..  debug dump: ${dump}`);
      throw e;
    }

    // The viewport pin: the topmost rendered message must stay at the same
    // viewport position across the prepend.
    const anchorBefore = await ws.evaluate(`(() => {
      const list = document.querySelector('.messages');
      list.scrollTop = list.scrollHeight; // bottom, like a real reader
      const first = list.querySelector('li .text');
      void cs;
      return JSON.stringify({ top: first ? first.getBoundingClientRect().top : null });
    })()`);
    await ws.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'load older')?.click()`);
    await pollPage(ws, `(() => {
      const items = [...document.querySelectorAll('.messages .text')];
      return items.some((el) => el.textContent === 'lunch?');
    })()`, 'older page prepends the pre-backfill messages', 15_000);
    const anchorAfter = await ws.evaluate(`(() => {
      const list = document.querySelector('.messages');
      const first = [...list.querySelectorAll('li .text')]
        .find((el) => el.textContent === 'hist 10');
      return JSON.stringify({ top: first ? first.getBoundingClientRect().top : null });
    })()`);
    // ≤8px: the load-older control unmounts above the list once the page
    // exhausts — a few pixels of layout collapse are the acceptable residue.
    const before = JSON.parse(String(anchorBefore)) as { top: number | null };
    const after = JSON.parse(String(anchorAfter)) as { top: number | null };
    check(before.top !== null && after.top !== null
      && Math.abs(after.top - before.top) <= 8,
      `viewport pinned across the prepend (${before.top} → ${after.top})`);
    await pollPage(ws, `document.querySelector('.load-older') === null`,
      'load-older hides when the history exhausts', 10_000);
    check(await ws.evaluate(`document.querySelectorAll('.messages li').length`) >= 65,
      'all 65 messages render after paging');
    await screenshot(ws, `${SHOT_DIR}/6-paged-history.png`);

    for (const c of [owner]) {
      try { await c.close(); } catch { /* best effort */ }
    }
    console.log(failures === 0 ? 'NOTIFICATIONS GATE GREEN' : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    if (kimPage) {
      killTree(kimPage.chrome);
      kimPage.ws.close();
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
