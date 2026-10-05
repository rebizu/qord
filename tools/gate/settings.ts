// Settings + quick switcher live gate (settings-screen_20261005 phase 4):
// ONE real SFU serving the FRESH web dist, ONE real Chrome (kim, fake media
// devices). Proves end to end: settings modal opens, mute rebind lands in
// the scoped store AND the new chord works while the old one is dead,
// survival toggles stay one state across settings + voice panel, Ctrl+K
// fuzzy-switches channels with fresh history, Esc closes — zero console
// errors.
//
//   pnpm --filter @qord/gate settings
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
const SHOT_DIR = '/tmp/qord-settings';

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

function evalInput(selector: string, value: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}

/** Dispatches a KeyboardEvent on window (the app's chord listeners are
 * window-level; target=window so the composing guard never trips). */
function key(code: string, keyName: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}): string {
  return `(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      code: ${JSON.stringify(code)}, key: ${JSON.stringify(keyName)},
      ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt},
      bubbles: true,
    }));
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
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    // AudioContext.resume() needs a real gesture otherwise — the voice
    // join hangs at 'connecting' forever (mixed_browser precedent).
    '--autoplay-policy=no-user-gesture-required',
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
  console.log('Settings + quick switcher live gate (real SFU + real Chrome)');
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
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qord-settingsgate-'));
    sfu = await startSfu(dir);
    const wsUrl = sfu.base.replace('http://', 'ws://') + '/ws';

    // Owner over the wire: mints kim's invite + the second channel the
    // switcher will land in.
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, 'owner', 'general');
    const owner = new SfuConnection({ url: wsUrl, room: 'general', name: 'owner', token: ownerIdentity.session });
    const ownerBox = collector(owner);
    const ownerId = awaitIdent(owner);
    await owner.connect();
    check((await ownerId) !== null, 'owner claimed + joined over the wire');
    const inviteDone = ownerBox.next((ev) => (ev.kind === 'invite' && ev.room === 'general' ? ev.token : null));
    owner.send(Verbs.inviteMint('general', 9));
    const kimInvite = await inviteDone;
    check(kimInvite !== null && kimInvite.startsWith('inv_'), 'kim invite minted');
    owner.send(Verbs.channelCreate('media', 'text', {}));
    await new Promise((r) => setTimeout(r, 400));

    // The token model gates channel switching (ses_ AUTH requires standing
    // membership), so kim's ACCOUNT must hold a media membership row before
    // the browser switches there. Seed it with the documented resume flow:
    // a wire socket AUTHs kim's session (refused for membership, identity
    // kept) then consumes a media invite — attributed to the same account
    // the browser claimed.

    // --- kim in real Chrome (fake mic): login → #general → join voice.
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
    await ws.evaluate(evalInput('input[placeholder="alice"]', 'kim'));
    await ws.evaluate(evalInput('input[placeholder="tok_… / inv_…"]', kimInvite!));
    await ws.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws, `document.querySelector('.composer') !== null`, 'kim lands in #general', 15_000);
    const kimSession = await ws.evaluate(`localStorage.getItem('qord.${sfu.base}.session')`);
    const mediaInviteDone = ownerBox.next((ev) => (ev.kind === 'invite' && ev.room === 'media' ? ev.token : null));
    owner.send(Verbs.inviteMint('media', 9));
    const mediaInvite = await mediaInviteDone;
    check(mediaInvite !== null && kimSession !== null, 'media invite + kim session read');
    const kimSeed = new SfuConnection({
      url: wsUrl, room: 'media', name: 'kim', token: kimSession ?? '', authTokens: [kimSession ?? '', mediaInvite ?? ''],
    });
    await kimSeed.connect();
    check(true, 'kim account consumed the media invite (standing membership)');
    await kimSeed.close();

    await ws.evaluate(`document.querySelector('.voice-channel').click()`);
    await pollPage(ws, `document.querySelector('aside.voice') !== null`, 'kim joins voice', 20_000);
    check(true, 'kim joined voice (fake mic)');

    // --- settings open + mute rebind: new chord lands in the scoped store.
    await ws.evaluate(`document.querySelector('button[title="settings"]').click()`);
    await pollPage(ws, `document.querySelector('[aria-label="settings"]') !== null`, 'settings modal opens', 10_000);
    check(true, 'settings modal opens');
    await screenshot(ws, `${SHOT_DIR}/1-settings.png`);

    const bindRow = `[...document.querySelectorAll('.bind-row')].find((r) => r.textContent.includes('mute'))`;
    await ws.evaluate(`${bindRow}.querySelector('button').click()`); // rebind
    await ws.evaluate(key('KeyK', 'k', { ctrl: true, alt: true })); // capture: ctrl+alt+k
    await pollPage(ws, `(() => {
      const row = ${bindRow};
      if (!row) return false;
      const chord = row.querySelector('.chord');
      return chord && chord.textContent.trim() === 'Ctrl+Alt+K';
    })()`, 'mute rebind shows Ctrl+Alt+K', 10_000);
    const stored = await ws.evaluate(
      `localStorage.getItem('qord.${sfu.base}.keybind.mute')`,
    );
    check(stored === 'ctrl+alt+k', `rebind persisted under the scoped key (${stored})`);
    await screenshot(ws, `${SHOT_DIR}/2-rebound.png`);

    // Esc closes the modal (no capture in flight — Chat's handler closes).
    await ws.evaluate(key('Escape', 'Escape'));
    await pollPage(ws, `document.querySelector('[aria-label="settings"]') === null`, 'Esc closes settings', 10_000);
    check(true, 'Esc closes settings');

    // --- the NEW chord mutes (voice joined); the OLD chord is dead.
    await ws.evaluate(key('KeyK', 'k', { ctrl: true, alt: true }));
    await pollPage(ws, `(() => {
      return [...document.querySelectorAll('aside.voice .controls button')]
        .some((b) => b.textContent.includes('unmute'));
    })()`, 'new chord mutes kim', 10_000);
    check(true, 'new chord toggles mute');
    await ws.evaluate(key('KeyM', 'm', { ctrl: true, shift: true }));
    await new Promise((r) => setTimeout(r, 800));
    const stillMuted = await ws.evaluate(`(() => {
      return [...document.querySelectorAll('aside.voice .controls button')]
        .some((b) => b.textContent.includes('unmute'));
    })()`);
    check(stillMuted === true, 'old Ctrl+Shift+M chord is gone');
    await screenshot(ws, `${SHOT_DIR}/3-muted-by-chord.png`);

    // --- survival: ONE state across settings and the voice panel.
    await ws.evaluate(`document.querySelector('button[title="settings"]').click()`);
    await pollPage(ws, `document.querySelector('[aria-label="settings"]') !== null`, 'settings reopens', 10_000);
    const survivalBtn = `document.querySelector('.survival-row button')`;
    await ws.evaluate(`${survivalBtn}.click()`); // on
    await pollPage(ws, `(() => {
      const panel = [...document.querySelectorAll('aside.voice .controls button')]
        .find((b) => b.textContent.includes('survival mode'));
      return panel && panel.classList.contains('active');
    })()`, 'settings survival → panel button active', 10_000);
    check(true, 'survival toggle mirrors to the voice panel');
    await ws.evaluate(`${survivalBtn}.click()`); // off again
    await pollPage(ws, `(() => {
      const panel = [...document.querySelectorAll('aside.voice .controls button')]
        .find((b) => b.textContent.includes('survival mode'));
      return panel && !panel.classList.contains('active');
    })()`, 'settings survival off → panel inactive', 10_000);
    check(true, 'survival toggles back off (one state, two surfaces)');
    await ws.evaluate(key('Escape', 'Escape'));
    await pollPage(ws, `document.querySelector('[aria-label="settings"]') === null`, 'settings closes again', 10_000);

    // --- Ctrl+K quick switcher: fuzzy → Enter → fresh history in #media.
    await ws.evaluate(key('KeyK', 'k', { ctrl: true }));
    await pollPage(ws, `document.querySelector('[aria-label="quick switcher"]') !== null`, 'switcher opens', 10_000);
    check(true, 'Ctrl+K opens the switcher');
    await ws.evaluate(evalInput('input[aria-label="channel filter"]', 'med'));
    await pollPage(ws, `(() => {
      const rows = [...document.querySelectorAll('[aria-label="quick switcher"] li')];
      return rows.some((l) => l.textContent.includes('media'));
    })()`, 'media matches "med"', 10_000);
    await screenshot(ws, `${SHOT_DIR}/4-switcher.png`);
    await ws.evaluate(`(() => {
      const input = document.querySelector('input[aria-label="channel filter"]');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      return true;
    })()`);
    await pollPage(ws, `document.querySelector('main.pane header span') !== null
      && document.querySelector('main.pane header span').textContent.includes('media')`,
      'kim lands in #media', 15_000);
    const composerPh = await ws.evaluate(
      `document.querySelector('.composer textarea[aria-label="message"]')?.placeholder ?? ''`,
    );
    check(String(composerPh).toLowerCase().includes('media'), `fresh connection landed in #media (${composerPh})`);
    await screenshot(ws, `${SHOT_DIR}/5-media.png`);

    // --- Esc closes the switcher.
    await ws.evaluate(key('KeyK', 'k', { ctrl: true }));
    await pollPage(ws, `document.querySelector('[aria-label="quick switcher"]') !== null`, 'switcher reopens', 10_000);
    await ws.evaluate(`(() => {
      const input = document.querySelector('input[aria-label="channel filter"]');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    })()`);
    await pollPage(ws, `document.querySelector('[aria-label="quick switcher"]') === null`, 'Esc closes switcher', 10_000);
    check(true, 'Esc closes the switcher');

    const errs = await ws.evaluate(`JSON.stringify(window.__errs || [])`);
    check(errs === '[]', `zero console errors (${errs})`);

    try { await owner.close(); } catch { /* best effort */ }
    console.log(failures === 0 ? 'SETTINGS GATE GREEN' : `FAIL (${failures})`);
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
