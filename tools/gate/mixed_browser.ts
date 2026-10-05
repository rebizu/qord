// Mixed browser gate (mixed-recordings_20260925 phase 3): a REAL Chrome
// (headless, FAKE media devices — synthetic camera pattern + tone) joins the
// qord web client, claims an invite, joins voice, and turns the camera on.
// The combined publisher must surface as ONE video sid (mic folded in, the
// standalone audio sid unpublished); the owner records it and the file
// decodes standalone as `mixed`. Then the survival toggle flips the camera
// to the video-only low rung + separate audio sid, and that recording
// classifies plain `video` — survival's topology is untouched.
//
//   pnpm --filter @qord/gate mixed-browser -- <boot_token>
// (server: QORD_URLS=http://127.0.0.1:8099 … fresh DB)
import { spawn, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import { AuthFlow, clipByteRange, webSocketFactory, type AuthStore } from '@qord/protocol';
import { checkMixedDecodes } from './mixed_decode';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8099/ws';
const HTTP_BASE = WS_URL.replace('ws://', 'http://').replace('/ws', '');
const BOOT_TOKEN = process.argv[2] ?? '';
const DEBUG_PORT = 9333;
const BROWSER_NAME = 'camuser';
const RECORD_MS = 7000;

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
// (native_connect.ts pattern: stdlib HTTP + hand-framed WS, Runtime.evaluate)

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
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails)}`);
      }
      return result?.value;
    });
  }

  private send(method: string, params: object, timeoutMs = 10_000): Promise<unknown> {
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

// ---------------------------------------------------------- raw control conn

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

  forget(): void {
    this.seen = [];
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

/** Current PUBS: the line rides the AUTH backfill (no request verb), so a
 * fresh observer connection snapshots it. */
async function pubsSnapshot(ownerSession: string): Promise<string[]> {
  const obs = await RawControl.open();
  obs.start();
  obs.send('JOIN vc:general name=observer');
  obs.send(`AUTH ${ownerSession}`);
  const line = await obs.expect(/^PUBS( entries=)?/);
  const entries = line.startsWith('PUBS entries=')
    ? line.slice('PUBS entries='.length).split(',').filter((e) => e.length > 0)
    : [];
  obs.send('BYE');
  return entries;
}

// ------------------------------------------------------------ browser drive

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
  waitFor(predSource, timeoutMs) {
    const pred = new Function('return (' + predSource + ')')();
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const tick = () => {
        let ok = false;
        try { ok = pred(); } catch (e) { reject(new Error(String(e))); return; }
        if (ok) { resolve(true); return; }
        if (Date.now() > deadline) { reject(new Error('page wait timeout: ' + predSource)); return; }
        setTimeout(tick, 250);
      };
      tick();
    });
  },
};
true;
`;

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

function launchChrome(): ChildProcess {
  return spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/qord-mixed-browser-${process.pid}`,
    '--no-first-run',
    `${HTTP_BASE}/`,
  ], { stdio: 'ignore' });
}

async function main(): Promise<number> {
  console.log('Mixed browser gate: real Chrome (fake devices) → combined publish → record → decode');

  // Owner: bootstrap claim + raw control (mint, record, PUBS).
  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await auth.claim(BOOT_TOKEN, 'opa', 'general');
  check(owner.session.startsWith('ses_'), 'bootstrap claim returns an owner session');
  const conn = await RawControl.open();
  conn.start();
  conn.send('JOIN general name=opa');
  conn.send(`AUTH ${owner.session}`);
  await conn.expect(/^OK/);
  await conn.expect(/^IDENT/);
  conn.send('INVITE_MINT room=general uses=1');
  const invite = / token=(\S+)/.exec(await conn.expect(/^INVITE /))?.[1] ?? '';
  check(invite.startsWith('inv_'), 'invite minted for the browser user');
  // Publications live in the VOICE room vc:general (one room per socket),
  // so the owner opens a dedicated control connection for it: mint the
  // room token on the general socket, consume it on the vc socket
  // (granting standing membership), then AUTH the session there.
  // TOKEN, not INVITE_MINT: voice rooms are ephemeral, NOT registry
  // channels — INVITE_MINT refuses them since channel-lifecycle shipped
  // (release-cut v0.8.0 battery catch; TOKEN is the product's own path).
  conn.send('TOKEN room=vc:general');
  const vcInvite = / token=(\S+)/.exec(await conn.expect(/^TOKEN /))?.[1] ?? '';
  check(vcInvite.startsWith('tok_'), 'vc:general room token minted (TOKEN verb)');
  const vc = await RawControl.open();
  vc.start();
  vc.send('JOIN vc:general name=opa');
  // Session first: refused for missing membership but KEEPS the identity,
  // so the follow-up invite AUTH attributes the grant to the account
  // (room_members row) — the documented multi-token order.
  vc.send(`AUTH ${owner.session}`);
  await vc.expect(/^ERR/);
  vc.send(`AUTH ${vcInvite}`);
  await vc.expect(/^OK/);
  try {
    await vc.expect(/^IDENT/);
  } catch (e) {
    const seen = (vc as unknown as { seen: string[] }).seen;
    throw new Error(`vc auth IDENT timeout; lines seen: ${JSON.stringify(seen.slice(0, 20))}`);
  }

  // Chrome with fake camera + mic opens the web client.
  const chrome = launchChrome();
  try {
    let page: CdpTarget | null = null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && !page) {
      try {
        const targets = JSON.parse(await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`)) as CdpTarget[];
        // Wait specifically for the app's page — an internal/newtab page
        // would evaluate fine but never show the login form.
        page = targets.find((t) => t.type === 'page' && t.url.startsWith(HTTP_BASE)) ?? null;
      } catch {
        // devtools endpoint not up yet
      }
      if (!page) await new Promise((r) => setTimeout(r, 400));
    }
    check(page !== null, 'chrome opened the web client');
    if (!page) throw new Error('no page target');
    const ws = await CdpWs.connect(page.webSocketDebuggerUrl);

    // WebCodecs must exist for the opus path the combined publisher uses.
    const webcodecsOk = await ws.evaluate(`typeof AudioEncoder !== 'undefined'`);
    if (webcodecsOk !== true) {
      const diag = await ws.evaluate(`JSON.stringify({
        href: location.href, title: document.title, ready: document.readyState,
        ua: navigator.userAgent.slice(0, 60),
      })`);
      console.log(`  ..  WebCodecs diag: ${diag}`);
    }
    check(webcodecsOk === true,
      'page has WebCodecs AudioEncoder (opus path available)');

    await ws.evaluate(PAGE_HELPERS);
    await pollPage(ws, `window.__qg && document.querySelector('input[placeholder="alice"]') !== null`,
      'login form', 15_000);
    await ws.evaluate(`window.__qg.setInput('input[placeholder="alice"]', '${BROWSER_NAME}')`);
    await ws.evaluate(`window.__qg.setInput('input[placeholder="tok_… / inv_…"]', '${invite}')`);
    await ws.evaluate(`window.__qg.clickText('claim invite & join')`);
    await pollPage(ws, `document.querySelector('.voice-channel') !== null`, 'chat view', 15_000);
    check(true, 'browser user claimed the invite and joined general');

    // Join voice, then camera — the combined publish replaces the audio sid.
    await ws.evaluate(`window.__qg.clickText('🔊 voice — join')`);
    await pollPage(ws, `document.querySelector('button') && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'camera on')`,
      'voice panel', 15_000);
    // State mirror for diagnostics + lost-click retries (Svelte may swallow
    // a synthetic click mid-render). The debug hook lands during join() —
    // wait for it before subscribing.
    await pollPage(ws, `typeof window.__qordSession === 'object' && window.__qordSession !== null`, 'session debug hook', 10_000);
    await ws.evaluate(`window.__vs='(none)'; window.__qordSession.subscribe(s => { window.__vs = JSON.stringify({ error: s.error, cameraOn: s.cameraOn }); }); true;`);
    await ws.evaluate(`window.__qg.clickText('camera on')`);
    try {
      await pollPage(ws,
        `window.__qordSession && window.__qordSession.publishedVideoSids && window.__qordSession.publishedVideoSids.length === 1`,
        'combined publish (exactly one video sid)', 12_000);
    } catch {
      // First click may be lost mid-render — retry only if the camera is
      // still off (the mirror reads Svelte's truth).
      const mirror = await ws.evaluate(`window.__vs`) as string;
      console.log(`    combined publish wait failed (mirror: ${mirror}) — retrying click`);
      if (!mirror.includes('"cameraOn":true')) {
        await ws.evaluate(`window.__qg.clickText('camera on')`);
      }
      await pollPage(ws,
        `window.__qordSession && window.__qordSession.publishedVideoSids && window.__qordSession.publishedVideoSids.length === 1`,
        'combined publish retry', 12_000);
    }
    const combinedSid = await ws.evaluate(`window.__qordSession.publishedVideoSids[0]`) as number;
    check(Number.isInteger(combinedSid) && combinedSid > 0, `combined publish is ONE video sid (${combinedSid})`);

    const entries = await pubsSnapshot(owner.session);
    const mine = entries.filter((e) => e.startsWith(`${BROWSER_NAME}:`));
    check(mine.length === 1, `PUBS shows exactly one entry for ${BROWSER_NAME} (${mine.join(' ')})`);
    check(mine[0]?.includes(':video:'), `the entry is the video publication (${mine[0]})`);
    check(mine[0]?.endsWith(':1'), `the entry is the native rung (${mine[0]})`);

    // Record the combined sid mid-stream.
    await new Promise((r) => setTimeout(r, 800)); // CONFIG settle
    vc.send(`RECORD_START sid=${combinedSid}`);
    const startedLine = await vc.expect(new RegExp(`RECORDING rec=\\d+ sid=${combinedSid} state=started|^ERR `));
    if (startedLine.startsWith('ERR')) throw new Error(`RECORD_START refused: ${startedLine}`);
    const recId = Number(/rec=(\d+)/.exec(startedLine)?.[1]);
    check(Number.isInteger(recId), `recording ${recId} opened on the combined sid`);
    await new Promise((r) => setTimeout(r, RECORD_MS));
    vc.send(`RECORD_STOP sid=${combinedSid}`);
    await vc.expect(new RegExp(`RECORDING rec=${recId} sid=${combinedSid} state=stopped`));
    check(true, `recorded ${RECORD_MS / 1000}s of the combined stream`);

    // Decode: picture AND sound in one file.
    const res = await fetch(`${HTTP_BASE}/recordings/${recId}?token=${owner.session}`);
    check(res.status === 200, `member token fetches recording ${recId} (status=${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    // The browser mic is OPUS passthrough (flags 0x01) — the pure-TS QOA
    // extractor in checkMixedDecodes correctly skips it, so the audio half
    // is asserted structurally: indexed AUDIO chunks with real payloads.
    const bdec = new (await import('@qord/qov')).QovStreamingDecoder({
      getSize: () => bytes.length,
      read: async (o, l) => bytes.subarray(o, o + l),
      isAvailable: (o, l) => o + l <= bytes.length,
      getLoadedSize: () => bytes.length,
      isComplete: () => true,
    });
    await bdec.parseHeader();
    await bdec.buildIndex(false);
    const chunks = bdec.getFileStats()?.chunks ?? [];
    const audioChunks = chunks.filter((c) => c.type === 0x10);
    check(audioChunks.length >= 20,
      `combined recording interleaves audio chunks (${audioChunks.length} over ${RECORD_MS} ms)`);
    check(bdec.frameCount >= 30, `combined recording indexes video frames (${bdec.frameCount})`);
    const first = await bdec.decodeFrame(0);
    check(first !== null, 'combined recording first frame decodes');
    const last = await bdec.decodeFrame(bdec.frameCount - 1);
    check(last !== null, 'combined recording last frame decodes (keyframe seek across audio)');
    check((await import('@qord/editor')).classifyMedia(chunks.map((c) => c.type)) === 'mixed',
      'combined recording classifies mixed');

    // --- survival: camera off → toggle → camera on ⇒ video-only low rung
    await ws.evaluate(`window.__qg.clickText('camera off')`);
    await pollPage(ws, `window.__qordSession.publishedVideoSids.length === 0`, 'camera off', 15_000);
    // The survival button carries a chord label span now (settings-screen)
    // — exact-text clickText no longer matches; find it structurally.
    await ws.evaluate(`(() => {
      const btn = [...document.querySelectorAll('aside.voice .controls button')]
        .find((b) => b.textContent.includes('survival mode'));
      if (!btn) throw new Error('survival button not found');
      btn.click();
      return true;
    })()`);
    await ws.evaluate(`window.__qg.clickText('camera on')`);
    await pollPage(ws, `window.__qordSession.publishedVideoSids.length === 1`, 'survival publish', 20_000);
    const survivalSid = await ws.evaluate(`window.__qordSession.publishedVideoSids[0]`) as number;
    const mine2 = (await pubsSnapshot(owner.session)).filter((e) => e.startsWith(`${BROWSER_NAME}:`));
    check(mine2.some((e) => e.includes(':video:2')), `survival publishes the video-only low rung (${mine2.join(' ')})`);
    check(mine2.some((e) => e.endsWith(':audio')), `survival keeps the mic on its own audio sid (${mine2.join(' ')})`);

    // Record the survival path: video-only ⇒ classifies plain video.
    await new Promise((r) => setTimeout(r, 800));
    vc.send(`RECORD_START sid=${survivalSid}`);
    const started2 = await vc.expect(new RegExp(`RECORDING rec=\\d+ sid=${survivalSid} state=started|^ERR `));
    if (started2.startsWith('ERR')) throw new Error(`RECORD_START refused: ${started2}`);
    const recId2 = Number(/rec=(\d+)/.exec(started2)?.[1]);
    await new Promise((r) => setTimeout(r, 4000));
    vc.send(`RECORD_STOP sid=${survivalSid}`);
    await vc.expect(new RegExp(`RECORDING rec=${recId2} sid=${survivalSid} state=stopped`));
    const res2 = await fetch(`${HTTP_BASE}/recordings/${recId2}?token=${owner.session}`);
    const bytes2 = new Uint8Array(await res2.arrayBuffer());
    const { classifyMedia } = await import('@qord/editor');
    const { QovStreamingDecoder } = await import('@qord/qov');
    const dec = new QovStreamingDecoder({
      getSize: () => bytes2.length,
      read: async (o, l) => bytes2.subarray(o, o + l),
      isAvailable: (o, l) => o + l <= bytes2.length,
      getLoadedSize: () => bytes2.length,
      isComplete: () => true,
    });
    await dec.parseHeader();
    await dec.buildIndex(false);
    const stats2 = dec.getFileStats();
    check(classifyMedia((stats2?.chunks ?? []).map((c) => c.type)) === 'video',
      'survival recording classifies plain video (topology unchanged)');

    // --- Phase 4 consumers (mixed-recordings_20260925)
    // Cut a clip from the mixed recording and upload it (node side).
    const durationUs = chunks.reduce((m, c) => Math.max(m, c.timestamp), 0);
    // Browser recordings stamp with performance.now() — timestamps are NOT
    // zero-based, so the cut starts at the first keyframe's own timestamp.
    const firstKeyUs = chunks.find((c) => c.type === 1)?.timestamp ?? 0;
    const clipRange = clipByteRange(
      chunks.map((c) => ({ offset: c.offset, size: c.size, timestamp: c.timestamp, type: c.type })),
      firstKeyUs,
      durationUs,
    );
    check(clipRange !== null, 'clip range resolves over the mixed recording');
    let clipShare = '';
    if (clipRange) {
      const clipBytes = new Uint8Array(clipRange.headerSize + clipRange.to - clipRange.from);
      clipBytes.set(bytes.subarray(0, clipRange.headerSize), 0);
      clipBytes.set(bytes.subarray(clipRange.from, clipRange.to), clipRange.headerSize);
      const up = await fetch(
        `${HTTP_BASE}/recordings/${recId}/clips?token=${owner.session}&duration_ms=${Math.round(durationUs / 1000)}`,
        { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: clipBytes },
      );
      check(up.status === 201, `mixed clip uploaded (HTTP ${up.status})`);
      clipShare = ((await up.json()) as { shareId?: string }).shareId ?? '';
    }

    // Create an edit over the mixed recording (owner, vc room member).
    const editRes = await fetch(
      `${HTTP_BASE}/edits?token=${owner.session}&room=${encodeURIComponent('vc:general')}&title=mixed%20gate`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lanes: { video: 1, audio: 1 }, segments: [] }),
      },
    );
    check(editRes.status === 201, `edit created (HTTP ${editRes.status})`);
    const editId2 = ((await editRes.json()) as { id?: number }).id ?? 0;

    // /c/<share>: the clip player paints the mixed clip (canvas pixels move).
    await ws.evaluate(`location.href = '/c/${clipShare}'`);
    await pollPage(ws, `document.getElementById('stage') !== null`, '/c page', 15_000);
    await ws.evaluate(`document.getElementById('play')?.click()`);
    await pollPage(ws, `(() => {
      const c = document.getElementById('stage');
      if (!c || c.width === 0) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 400) sum += d[i];
      return sum > 0;
    })()`, '/c canvas has painted content', 15_000);
    check(true, 'clip player paints the mixed clip');

    // Back to the app: the editor page places BOTH segments from the mixed
    // source (catalog chip says mixed; add via the source list click).
    await ws.evaluate(`location.href = '/edit/${editId2}'`);
    await pollPage(ws, `document.querySelector('#source-list .chip.mixed') !== null`, 'editor catalog mixed chip', 30_000);
    check(true, 'editor catalog shows the mixed source');
    await ws.evaluate(`document.querySelector('#source-list li .chip.mixed')?.closest('li')?.click()`);
    await pollPage(ws, `window.__qordEditor && window.__qordEditor.edl && window.__qordEditor.edl.segments.length === 2`,
      'mixed add places both segments', 10_000);
    const lanes = await ws.evaluate(`window.__qordEditor.edl.segments.map((s) => s.lane.kind).sort().join('+')`);
    check(lanes === 'audio+video', `segments land on both lanes (${lanes})`);

    ws.close();
  } finally {
    chrome.kill();
  }

  await conn.expect(/__never__/, 1).catch(() => {});
  console.log(failures === 0 ? 'MIXED BROWSER GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('browser gate failed:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
