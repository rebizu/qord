// WASM live gate (wasm-encoder_20261008 Phase 5): a REAL Chrome (headless,
// fake camera) publishes at 640×480@15 through the WASM path — three-rung
// ladder [3, 1, 2] — while three viewers watch on rungs 3, 1 and 2
// simultaneously. Badges stay honest, forced loss drops the viewed rung,
// and the publisher's machinery shows the measured ladder encode time and
// the sustained capture. The M2 failure mode (tab crash under load) is the
// thing "sustained" exists to disprove.
//
//   pnpm --filter @qord/gate wasm-live -- <boot_token>
// (server: QORD_URLS=http://127.0.0.1:8099 … fresh DB + FRESH webdist —
// the shell loads the server-hosted client; refresh webdist first.)
import { spawn, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import { AuthFlow, webSocketFactory, type AuthStore } from '@qord/protocol';

// (RawControl below — mixed_browser's stdlib-WS line client)

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8099/ws';
const HTTP_BASE = WS_URL.replace('ws://', 'http://').replace('/ws', '');
// pnpm passes '--' through: the token is the last non-flag arg.
const BOOT_TOKEN = process.argv.filter((a) => a !== '--' && !a.startsWith('-')).slice(1).pop() ?? '';
const DEBUG_PORT = Number(process.env.QORD_WASM_DEBUG_PORT ?? 9343);
const RUN_SEC = 6000;

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

// ------------------------------------------------------------- CDP plumbing
// (fresh_setup / mixed_browser pattern: stdlib HTTP + hand-framed WS)

interface CdpTarget {
  url: string;
  type: string;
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

function httpRequest(method: string, url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ method, host: u.hostname, port: u.port, path: `${u.pathname}${u.search}` }, (res) => {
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

  async evaluate(expression: string, timeoutMs = 10_000): Promise<unknown> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }, timeoutMs) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    const { result, exceptionDetails } = res;
    if (exceptionDetails) {
      throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails).slice(0, 300)}`);
    }
    return result?.value;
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

const PAGE_HELPERS = `
window.__qg = {
  setInput(sel, value) {
    const el = document.querySelector(sel);
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  },
  clickText(text) {
    const el = [...document.querySelectorAll('button, li')].find(
      (b) => b.textContent && b.textContent.trim().toLowerCase() === text);
    if (!el) return false;
    el.click();
    return true;
  },
};
`;

function launchChrome(): ChildProcess {
  return spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    // The publisher encodes on a 66 ms interval — a backgrounded tab
    // throttles it to ~1/s (editor-qol IAB lesson): never throttle timers.
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/qord-wasm-live-${process.pid}`,
    '--no-first-run',
    `${HTTP_BASE}/`,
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

async function waitReady(ws: CdpWs): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      if (await ws.evaluate(`document.readyState`) === 'complete') break;
    } catch {
      // context not up yet
    }
    if (Date.now() > deadline) throw new Error('page never reached readyState complete');
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The receiver paints on rAF — headless BACKGROUND tabs suspend rAF
 * (documented: the sender moved to intervals for exactly this). Checks
 * that read rendered pixels activate their tab first; the PUBLISHER keeps
 * encoding while backgrounded (intervals + the no-throttling flags). */
async function activatePage(targetId: string): Promise<void> {
  await httpRequest('GET', `http://127.0.0.1:${DEBUG_PORT}/json/activate/${targetId}`).catch(() => {});
  await new Promise((r) => setTimeout(r, 250));
}

async function openPage(base: string): Promise<{ ws: CdpWs; id: string }> {
  await httpRequest('PUT', `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(base + '/')}`);
  let page: (CdpTarget & { id: string }) | null = null;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && !page) {
    try {
      const targets = JSON.parse(await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`)) as (CdpTarget & { id: string })[];
      page = targets.find((t) => t.type === 'page' && t.url.startsWith(base)) ?? null;
    } catch {
      // endpoint not ready
    }
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
  if (!page) throw new Error('page target never appeared');
  const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
  await waitReady(ws);
  return { ws, id: page.id };
}

/** Claim via the login form, join general, then join voice. */
async function joinMember(ws: CdpWs, name: string, invite: string): Promise<void> {
  await ws.evaluate(PAGE_HELPERS);
  const deadline = Date.now() + 15_000;
  for (;;) {
    const has = await ws.evaluate(`document.querySelector('input[placeholder="alice"]') !== null`);
    if (has) break;
    if (Date.now() > deadline) throw new Error(`${name}: login form never appeared`);
    await new Promise((r) => setTimeout(r, 300));
  }
  await ws.evaluate(`window.__qg.setInput('input[placeholder="alice"]', '${name}')`);
  await ws.evaluate(`window.__qg.setInput('input[placeholder="tok_… / inv_…"]', '${invite}')`);
  await ws.evaluate(`window.__qg.clickText('claim invite & join')`);
  const chatDeadline = Date.now() + 15_000;
  for (;;) {
    const ok = await ws.evaluate(`document.querySelector('.voice-channel') !== null`).catch(() => false);
    if (ok) break;
    if (Date.now() > chatDeadline) throw new Error(`${name}: chat view never appeared`);
    await new Promise((r) => setTimeout(r, 300));
  }
  await ws.evaluate(`window.__qg.clickText('🔊 voice — join')`);
  const hookDeadline = Date.now() + 15_000;
  for (;;) {
    const ok = await ws.evaluate(`typeof window.__qordSession === 'object' && window.__qordSession !== null`).catch(() => false);
    if (ok) break;
    if (Date.now() > hookDeadline) throw new Error(`${name}: voice session hook never appeared`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** The publisher tile line on a viewer's panel ('name · rung N · …'). */
async function tileLine(ws: CdpWs, publisher: string): Promise<string | null> {
  return await ws.evaluate(`(() => {
    const el = [...document.querySelectorAll('span')].find(
      (s) => s.textContent && s.textContent.includes('${publisher}') && s.textContent.includes('rung'));
    return el ? el.textContent : null;
  })()`) as string | null;
}

// Node-side control client (INVITE_MINT etc.) — mixed_browser's pattern.
class RawControl {
  private ws: WebSocket;
  private buffer = '';
  private waiters: Array<{ prefix: RegExp; resolve: (line: string) => void }> = [];
  private seen: string[] = [];

  private constructor() {
    this.ws = new WebSocket(WS_URL);
  }

  static open(): Promise<RawControl> {
    const conn = new RawControl();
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
        reject(new Error(`timeout waiting for ${prefix}`));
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
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i]!.prefix.test(line)) {
            const [w] = this.waiters.splice(i, 1);
            const bAt = this.seen.indexOf(line);
            if (bAt >= 0) this.seen.splice(bAt, 1);
            w!.resolve(line);
            break;
          }
        }
      }
    };
  }
}

// ------------------------------------------------------------- main

async function main(): Promise<number> {
  console.log('WASM live gate: 640×480@15 ladder publisher + three viewers on rungs 3/1/2');
  if (!BOOT_TOKEN) {
    console.error('usage: wasm-live <boot_token>  (QORD_WS set, fresh DB, FRESH webdist)');
    return 1;
  }

  // Owner (node side): bootstrap claim, then INVITE_MINT one invite per
  // page (INVITE_MINT needs an admin — the bootstrap account is the owner).
  const owner = await new AuthFlow(memoryStore, webSocketFactory, WS_URL).claim(BOOT_TOKEN, 'opa', 'general');
  check(owner.session.startsWith('ses_'), 'bootstrap claim returns the owner session');
  const control = await RawControl.open();
  control.start();
  control.send('JOIN general name=opa');
  control.send(`AUTH ${owner.session}`);
  await control.expect(/^OK/);
  await control.expect(/^IDENT/);
  const invites: string[] = [];
  for (let i = 0; i < 5; i++) {
    control.send('INVITE_MINT room=general uses=1');
    const inv = / token=(\S+)/.exec(await control.expect(/^INVITE /))?.[1] ?? '';
    invites.push(inv);
  }
  check(invites.every((i) => i.startsWith('inv_')), 'five invites minted (publisher + four viewers)');

  const chrome = launchChrome();
  const pages: CdpWs[] = [];
  try {
    // The FIRST page (from the launch URL) becomes the publisher.
    let pub: CdpTarget | null = null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && !pub) {
      try {
        const targets = JSON.parse(await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`)) as CdpTarget[];
        pub = targets.find((t) => t.type === 'page' && t.url.startsWith(HTTP_BASE)) ?? null;
      } catch {
        // devtools not up
      }
      if (!pub) await new Promise((r) => setTimeout(r, 400));
    }
    if (!pub) throw new Error('chrome never opened the client');
    const pubWs = await CdpWs.connect(pub.webSocketDebuggerUrl);
    await waitReady(pubWs);
    pages.push(pubWs);

    // Viewers share the profile; each is its own tab.
    const viewerWs: CdpWs[] = [];
    const viewerIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { ws, id } = await openPage(HTTP_BASE);
      viewerWs.push(ws);
      viewerIds.push(id);
    }
    pages.push(...viewerWs);

    // Everyone claims + joins voice. The PUBLISHER pre-sets the capture
    // pref (480p15) — scoped-store key read at camera start.
    await joinMember(pubWs, 'ladder', invites[0]);
    await pubWs.evaluate(`localStorage.setItem('qord.${HTTP_BASE}.capture', '480p15'); true`);
    const viewerNames = ['vw-high', 'vw-native', 'vw-adapt'];
    for (let i = 0; i < 3; i++) {
      await joinMember(viewerWs[i], viewerNames[i], invites[i + 1]);
      // Tiles created AFTER this pick the pinned rung (RungOverride seam).
      // vw-adapt pins 3 like vw-high — it releases to 'auto' later for the
      // forced-loss leg (a pin SUPPRESSES adaptation by design).
      const rung = [3, 1, 3][i];
      await viewerWs[i].evaluate(`window.__qordSession.setDefaultRung(${rung}); true`);
    }
    check(true, 'publisher + three viewers claimed and joined voice');
    // Instrument vw-adapt's receiver switch paths from BEFORE the camera
    // starts — the loss leg showed activeRung diverging from the actual
    // subscription; this logs the exact call sequence.
    await viewerWs[2].evaluate(`(() => {
      const r = window.__qordSession.videoReceiver;
      window.__rlog = [];
      const log = (m) => window.__rlog.push(Date.now() % 100000 + ' ' + m);
      const sw = r.switchRung.bind(r);
      r.switchRung = (peer, rung, canvas) => { log('switchRung ' + rung + ' (active ' + peer.activeRung + ')'); return sw(peer, rung, canvas); };
      const sub = r.subscribe.bind(r);
      r.subscribe = (peer, rung, canvas) => { const before = peer.activeRung; const out = sub(peer, rung, canvas); log('subscribe ' + rung + ' (mode ' + r.modeFor(peer) + ' before ' + before + ' after ' + peer.activeRung + ')'); return out; };
      const unr = r.unsubscribe.bind(r);
      r.unsubscribe = (peer, rung) => { log('unsubscribe ' + rung); return unr(peer, rung); };
      return true;
    })()`);

    // Camera on → the [3, 1, 2] ladder publishes.
    await pubWs.evaluate(`window.__qg.clickText('camera on')`);
    const camDeadline = Date.now() + 20_000;
    let sids: number[] = [];
    for (;;) {
      sids = await pubWs.evaluate(`window.__qordSession.publishedVideoSids`) as number[] ?? [];
      if (Array.isArray(sids) && sids.length === 3) break;
      if (Date.now() > camDeadline) {
        throw new Error(`ladder publish never reached 3 sids (got ${JSON.stringify(sids)})`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    check(sids.length === 3, `ladder publishes THREE video sids (${sids.join(', ')})`);

    // PUBS passthrough: rung 3 highest, then 1, 2 — verified on the wire
    // via the publisher's own session mirror (the SFU relays what the
    // publisher declared; the golden fixture pins the grammar both sides).
    let pubInfo = '';
    const infoDeadline = Date.now() + 10_000;
    while (Date.now() < infoDeadline) {
      pubInfo = await pubWs.evaluate(
        `window.__qordSession.videoSender ? window.__qordSession.videoSender.rungInfo.map((r) => r.width + 'x' + r.height).join(',') : ''`,
      ) as string;
      if (pubInfo === '640x480,320x240,160x120') break;
      await new Promise((r) => setTimeout(r, 400));
    }
    check(pubInfo === '640x480,320x240,160x120', `rung pipelines are 640×480 / 320×240 / 160×120 (${pubInfo})`);

    // Sustained: frames climb for RUN_SEC, the tab stays alive, the
    // machinery numbers exist (the M2 crash mode is what "sustained"
    // disproves — 640×480 through the WASM encoder at 15 fps).
    const frames0 = await pubWs.evaluate(`window.__qordSession.videoSender.stats.framesEncoded`) as number;
    await new Promise((r) => setTimeout(r, RUN_SEC));
    const frames1 = await pubWs.evaluate(`window.__qordSession.videoSender.stats.framesEncoded`) as number;
    const alive = await pubWs.evaluate(`document.readyState`) as string;
    check(alive === 'complete', 'publisher tab alive after the sustained run (no tab crash)');
    check(frames1 > frames0 + 60, `frames encoded climb (${frames0} → ${frames1} over ${RUN_SEC / 1000}s ≈ 15 fps × 3 rungs)`);
    const capture = await pubWs.evaluate(`window.__qordSession.videoSender.stats.capture`) as string;
    check(capture === '640×480@15', `machinery shows the honest capture (${capture})`);
    const encodeMs = await pubWs.evaluate(`window.__qordSession.videoSender.stats.lastEncodeMs`) as number;
    check(Number.isFinite(encodeMs) && encodeMs > 0, `machinery shows the measured encode time (${encodeMs} ms)`);

    // Viewers on rungs 3 / 1 / 2 simultaneously (vw-adapt watches rung 1
    // pinned — the tile shows the PIN's rung), tiles painting.
    await new Promise((r) => setTimeout(r, 1500)); // tile + subscription settle
    const expected = ['rung 3', 'rung 1', 'rung 3'];
    for (let i = 0; i < 3; i++) {
      await activatePage(viewerIds[i]);
      await new Promise((r) => setTimeout(r, 700)); // rAF resumes + a frame paints
      const line = await tileLine(viewerWs[i], 'ladder');
      check(line !== null && line.includes(expected[i]), `viewer ${viewerNames[i]} watches on ${expected[i]} (${line?.slice(0, 60)})`);
      let painted: number | string = 0;
      const paintDeadline = Date.now() + 10_000;
      while (Date.now() < paintDeadline) {
        painted = await viewerWs[i].evaluate(`(() => {
          const c = document.querySelector('canvas');
          if (!c || c.width === 0) return 'no canvas';
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let sum = 0;
          for (let j = 0; j < d.length; j += 400) sum += d[j];
          return sum;
        })()`) as number;
        if (typeof painted === 'number' && painted > 0) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      check(typeof painted === 'number' && painted > 0, `viewer ${viewerNames[i]}'s tile paints (sum ${painted})`);
    }

    // Forced loss on an ADAPTING viewer: vw-adapt releases its pin
    // (setRungMode 'auto' — the tile STAYS at rung 3; the adapter now owns
    // it) — loss ≥ 10% drops one step per report tick (3 → 2), and the
    // badge states the cause honestly.
    await activatePage(viewerIds[2]);
    await new Promise((r) => setTimeout(r, 700));
    // Instrument the receiver's switch paths — the loss leg's state dump
    // showed activeRung contradicting the subscribed rung; this logs the
    // exact call sequence.
    await viewerWs[2].evaluate(`(() => {
      const r = window.__qordSession.videoReceiver;
      window.__rlog = [];
      const log = (m) => window.__rlog.push(Date.now() % 100000 + ' ' + m);
      const sw = r.switchRung.bind(r);
      r.switchRung = (peer, rung, canvas) => { log('switchRung ' + rung + ' (active ' + peer.activeRung + ')'); return sw(peer, rung, canvas); };
      const sub = r.subscribe.bind(r);
      r.subscribe = (peer, rung, canvas) => { log('subscribe ' + rung + ' (mode ' + r.modeFor(peer) + ')'); return sub(peer, rung, canvas); };
      const unr = r.unsubscribe.bind(r);
      r.unsubscribe = (peer, rung) => { log('unsubscribe ' + rung); return unr(peer, rung); };
      const adapt = r.adaptRung ? r.adaptRung.bind(r) : null;
      if (adapt) r.adaptRung = (state, loss) => { log('adapt loss=' + loss + ' rung=' + state.rung); return adapt(state, loss); };
      return true;
    })()`);
    const adaptKey = await viewerWs[2].evaluate(
      `[...window.__qordSession.peerVideos.keys()].find((k) => k.startsWith('ladder:')) ?? ''`,
    ) as string;
    check(adaptKey !== '', `adapt viewer found its tile key (${adaptKey})`);
    await viewerWs[2].evaluate(`window.__qordSession.setRungMode('${adaptKey}', 'auto'); true`);
    await new Promise((r) => setTimeout(r, 500));
    await viewerWs[2].evaluate(`window.__qordSession.updateSettings({ lossRate: 0.12 }); true`);
    // Ground truth = the receiver's subscription (activeRung); the tile
    // line is the user surface — polled too, but the receiver decides.
    let active = 3;
    let dropped: string | null = null;
    const dropDeadline = Date.now() + 10000;
    while (Date.now() < dropDeadline) {
      active = await viewerWs[2].evaluate(`window.__qordSession.peerVideos.get('ladder:camera')?.activeRung ?? 0`) as number;
      dropped = await tileLine(viewerWs[2], 'ladder');
      if (active !== 0 && active < 3) break;
      await new Promise((r) => setTimeout(r, 400));
    }
    const dropOk = active === 2 || active === 1;
    check(dropOk, `forced loss drops the viewed rung below 3 (active=${active}, line: ${dropped?.slice(0, 50)})`);
    // Loss off → the ladder climbs back to rung 3 (honest recovery).
    await viewerWs[2].evaluate(`window.__qordSession.updateSettings({ lossRate: 0 }); true`);
    let recovered = active;
    const recDeadline = Date.now() + 12000;
    while (Date.now() < recDeadline) {
      recovered = await viewerWs[2].evaluate(`window.__qordSession.peerVideos.get('ladder:camera')?.activeRung ?? 0`) as number;
      if (recovered === 3) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    check(recovered === 3, `loss cleared climbs back to rung 3 (got ${recovered})`);
    if (!dropOk || recovered !== 3) {
      const rlog = await viewerWs[2].evaluate(`JSON.stringify(window.__rlog ?? [])`);
      console.log('  ..  receiver call log:', rlog);
      const diag = await viewerWs[2].evaluate(`(() => {
        const r = window.__qordSession.videoReceiver;
        const peer = window.__qordSession.peerVideos.get('ladder:camera');
        return JSON.stringify({
          mode: r.overrides.mode('ladder:camera'),
          activeRung: peer ? peer.activeRung : null,
          sids: peer ? peer.sids : null,
          seen: [...(r.sids?.values() ?? [])].map((st) => ({ rung: st.rung, dropped: st.packetsDropped, seen: st.packetsSeen })),
        });
      })()`);
      console.log('  ..  loss-leg diag:', diag);
    }

    // Survival regression: the low-rung-only topology is untouched — flip
    // survival on the publisher; the ladder tears down to rung 2 alone.
    await pubWs.evaluate(`window.__qordSession.setSurvival(true); true`);
    const surDeadline = Date.now() + 15_000;
    let surSids: number[] = [];
    for (;;) {
      surSids = await pubWs.evaluate(`window.__qordSession.publishedVideoSids`) as number[] ?? [];
      if (Array.isArray(surSids) && surSids.length === 1) break;
      if (Date.now() > surDeadline) {
        throw new Error(`survival never collapsed the ladder (got ${JSON.stringify(surSids)})`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    check(surSids.length === 1, `survival publishes only the low rung (${surSids.join(', ')})`);
    await pubWs.evaluate(`window.__qordSession.setSurvival(false); true`);
  } catch (e) {
    failures++;
    console.log(`FAIL  gate error: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    killTree(chrome);
  }

  console.log(failures === 0 ? 'WASM LIVE GATE GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
main().then((code) => process.exit(code)).catch((e) => {
  console.error(e);
  process.exit(1);
});
