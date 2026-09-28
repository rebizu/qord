// Editor handles gate (editor-followups_20260928 phase 2): a REAL headless
// Chrome drives the /edit page over CDP — add an overlay from the panel,
// click-select it on the stage, DRAG it, rotate via the rotation handle,
// resize via the size handle, Escape-deselect, Delete-remove — asserting
// the EDL changed after each interaction, with screenshots at every step.
//
//   pnpm --filter @qord/gate editor-handles -- <boot_token>
// (server: fresh DB + webdist serving the current editor bundle)
import { spawn, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import { AuthFlow, webSocketFactory, type AuthStore } from '@qord/protocol';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8099/ws';
const HTTP_BASE = WS_URL.replace('ws://', 'http://').replace('/ws', '');
const BOOT_TOKEN = process.argv[2] ?? '';
const DEBUG_PORT = 9334;
const SHOT_DIR = '/tmp/editor-handles';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

// --------------------------------------------------- CDP plumbing (CDP gate
// pattern: mixed_browser.ts) — stdlib HTTP + hand-framed WS.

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

  evaluate(expression: string, timeoutMs = 12_000): Promise<unknown> {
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

  /** Page.captureScreenshot → PNG bytes (written to SHOT_DIR by the caller). */
  screenshot(): Promise<Buffer> {
    return this.send('Page.captureScreenshot', { format: 'png' }, 12_000).then((res) => {
      const { data } = res as { data?: string };
      if (!data) throw new Error('no screenshot data');
      return Buffer.from(data, 'base64');
    });
  }

  private send(method: string, params: object, timeoutMs = 12_000): Promise<unknown> {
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

async function shot(ws: CdpWs, name: string): Promise<void> {
  fs.writeFileSync(`${SHOT_DIR}/${name}.png`, await ws.screenshot());
}

function launchChrome(): ChildProcess {
  return spawn(process.env.CHROME_BIN ?? 'google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/qord-editor-handles-${process.pid}`,
    '--no-first-run',
    '--window-size=1400,900',
    `${HTTP_BASE}/`,
  ], { stdio: 'ignore' });
}

// Page-side helpers: pointer event dispatch in STAGE CANVAS coordinates
// (the module maps through getBoundingClientRect) + keyboard.
const PAGE_HELPERS = `
window.__eh = {
  stageRect() {
    const c = document.getElementById('stage');
    const r = c.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, cw: c.width, ch: c.height };
  },
  // css coords for a canvas-px point
  toCss(px, py) {
    const r = this.stageRect();
    return { x: r.left + (px / r.cw) * r.width, y: r.top + (py / r.ch) * r.height };
  },
  pointer(type, px, py) {
    const c = document.getElementById('stage');
    const p = this.toCss(px, py);
    c.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, isPrimary: true,
      clientX: p.x, clientY: p.y, button: 0, buttons: 1,
    }));
  },
  drag(fromPx, fromPy, toPx, toPy) {
    this.pointer('pointerdown', fromPx, fromPy);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      this.pointer('pointermove', fromPx + ((toPx - fromPx) * i) / steps, fromPy + ((toPy - fromPy) * i) / steps);
    }
    this.pointer('pointerup', toPx, toPy);
  },
  key(key) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  },
  // Text width via the same measurement the app uses.
  textWidth(line, fontPx) {
    const ctx = new OffscreenCanvas(0, 0).getContext('2d');
    ctx.font = fontPx + 'px sans-serif';
    return ctx.measureText(line).width;
  },
  anchor() {
    const ov = window.__qordEditor.edl.overlays[0];
    return { x: (ov.x ?? 0.5) * this.stageRect().cw, y: (ov.y ?? 0.9) * this.stageRect().ch };
  },
};
true;
`;

async function main(): Promise<number> {
  console.log('Editor handles gate: real Chrome drives overlay select/drag/rotate/size');
  fs.mkdirSync(SHOT_DIR, { recursive: true });

  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await auth.claim(BOOT_TOKEN, 'opa', 'general');
  check(owner.session.startsWith('ses_'), 'bootstrap claim returns an owner session');

  const editRes = await fetch(
    `${HTTP_BASE}/edits?token=${owner.session}&room=general&title=handles%20gate`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lanes: { video: 1, audio: 1 }, segments: [], overlays: [] }),
    },
  );
  check(editRes.status === 201, `edit created (HTTP ${editRes.status})`);
  const editId = ((await editRes.json()) as { id?: number }).id ?? 0;

  const chrome = launchChrome();
  try {
    let page: CdpTarget | null = null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && !page) {
      try {
        const targets = JSON.parse(await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`)) as CdpTarget[];
        page = targets.find((t) => t.type === 'page' && t.url.startsWith(HTTP_BASE)) ?? null;
      } catch {
        // devtools endpoint not up yet
      }
      if (!page) await new Promise((r) => setTimeout(r, 400));
    }
    check(page !== null, 'chrome opened the web client');
    if (!page) throw new Error('no page target');
    const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
    await ws.send('Page.enable');
    // The /json/list target already reports the requested URL while the
    // navigation is provisional — until a real document commits,
    // localStorage throws SecurityError (code 18). Poll for a committed
    // document first (mixed-browser absorbs the same race by polling for
    // the login form before touching anything).
    {
      const committed = Date.now() + 20_000;
      for (;;) {
        const state = await ws.evaluate(
          `(function(){ try { localStorage.setItem('__qord_probe', '1'); return 'ok'; } catch (e) { return document.readyState; } })()`,
        ).catch(() => 'evaluate-throw');
        if (state === 'ok') break;
        if (Date.now() > committed) throw new Error('page never committed a loadable document (localStorage stayed unavailable)');
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await ws.evaluate(PAGE_HELPERS);

    // Session first (the editor page reads it at boot), then the editor page.
    await ws.evaluate(`localStorage.setItem('qord.session', ${JSON.stringify(owner.session)}); true`);
    await ws.evaluate(`location.href = '/edit/${editId}'`);
    await pollPage(ws, `window.__qordEditor && window.__qordEditor.edl`,
      'editor page booted', 20_000).catch(async (e) => {
        const state = await ws.evaluate(`JSON.stringify({
          status: document.getElementById('status')?.textContent ?? null,
          error: document.querySelector('.error')?.textContent ?? null,
        })`).catch(() => '(probe failed)');
        throw new Error(`${e instanceof Error ? e.message : e}; page: ${state}`);
      });
    // The navigation created a fresh JS context — re-inject the helpers.
    await ws.evaluate(PAGE_HELPERS);

    // Open the panel, add an overlay at the playhead.
    await ws.evaluate(`document.getElementById('btn-overlay').click(); true`);
    await ws.evaluate(`[...document.querySelectorAll('#overlay-panel button')].find(b => b.textContent === '+ add').click(); true`);
    check(await ws.evaluate(`window.__qordEditor.edl.overlays.length === 1`) === true, 'panel + add created an overlay');
    await shot(ws, '1-added');

    // Click-select on the stage (anchor at 0.5 / 0.9 by default).
    const anchor = JSON.parse((await ws.evaluate(`JSON.stringify(window.__eh.anchor())`)) as string) as { x: number; y: number };
    await ws.evaluate(`window.__eh.pointer('pointerdown', ${anchor.x}, ${anchor.y}); window.__eh.pointer('pointerup', ${anchor.x}, ${anchor.y}); true`);
    const selected = await ws.evaluate(`window.__qordEditor.selectedOverlay !== null`);
    check(selected === true, 'click on the overlay selects it');
    const rowSelected = await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row.selected') !== null`);
    if (!rowSelected) {
      const diag = await ws.evaluate(`JSON.stringify({
        rows: document.querySelectorAll('#overlay-panel .overlay-row').length,
        indexes: [...document.querySelectorAll('#overlay-panel .overlay-row')].map(r => r.dataset.overlayIndex),
        sel: window.__qordEditor.selectedOverlay === null ? null : 'set',
      })`);
      console.log(`    diag: ${diag}`);
    }
    check(rowSelected === true, 'panel row highlights in sync');
    await shot(ws, '2-selected');

    // Drag: anchor moves toward the drop point (clamped fractions).
    await ws.evaluate(`window.__eh.drag(${anchor.x}, ${anchor.y}, ${anchor.x - 80}, ${anchor.y - 90}); true`);
    {
      const pos = JSON.parse(await ws.evaluate(`JSON.stringify({ x: window.__qordEditor.edl.overlays[0].x, y: window.__qordEditor.edl.overlays[0].y })`) as string) as { x: number; y: number };
      check(pos.x !== undefined && Math.abs(pos.x - 0.5 + 80 / 640) < 0.02 && Math.abs(pos.y - 0.9 + 90 / 360) < 0.02,
        `drag moves x/y (${JSON.stringify(pos)})`);
    }
    await shot(ws, '3-dragged');

    // --- multi-line (phase 3): set two lines through the REAL textarea,
    // deselect (handles would pollute pixels), and count bright text bands.
    await ws.evaluate(`(() => {
      const ta = document.querySelector('#overlay-panel .overlay-row textarea');
      ta.value = 'AAAA\\nBBBB';
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    check(await ws.evaluate(`window.__qordEditor.edl.overlays[0].text === 'AAAA\\nBBBB'`) === true,
      'textarea persists the newline into ov.text');
    await ws.evaluate(`window.__eh.key('Escape'); true`);
    await new Promise((r) => setTimeout(r, 120)); // a frame loop pass
    const bands = JSON.parse((await ws.evaluate(`(() => {
      const c = document.getElementById('stage');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const rows = [];
      for (let y = 0; y < c.height; y++) {
        let bright = 0;
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) bright++;
        }
        rows.push(bright >= 3);
      }
      // count distinct bands of bright rows separated by dark gaps
      let bands = 0, inBand = false;
      for (const b of rows) {
        if (b && !inBand) { bands++; inBand = true; }
        else if (!b) inBand = false;
      }
      return JSON.stringify({ bands });
    })()`)) as string) as { bands: number };
    check(bands.bands === 2, `two-line overlay renders two text bands (${bands.bands})`);
    await shot(ws, '3b-multiline');
    // Re-select for the rotation/size steps (row click).
    await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row').click(); true`);

    // Rotate: grab the rotation handle (anchor + textWidth + arm, rotated —
    // rotation is still 0 here so local == screen) and swing it down ~45°.
    {
      const hpts = JSON.parse((await ws.evaluate(`JSON.stringify(window.__qordEditor.overlayHandles())`)) as string) as { rotate: { x: number; y: number }; size: { x: number; y: number } };
      const a = JSON.parse(await ws.evaluate(`JSON.stringify(window.__eh.anchor())`) as string) as { x: number; y: number };
      const hx = hpts.rotate.x;
      const hy = hpts.rotate.y;
      // Swing the handle 45° downward around the anchor (canvas y down).
      const r = Math.hypot(hx - a.x, hy - a.y);
      const tx = a.x + r * Math.cos(Math.PI / 4);
      const ty = a.y + r * Math.sin(Math.PI / 4);
      await ws.evaluate(`window.__eh.drag(${hx}, ${hy}, ${tx}, ${ty}); true`);
      const rot = await ws.evaluate(`window.__qordEditor.edl.overlays[0].rotation ?? 0`) as number;
      if (Math.abs(rot - 45) >= 8) {
        const diag = await ws.evaluate(`JSON.stringify({
          handles: window.__qordEditor.overlayHandles(),
          sel: window.__qordEditor.selectedOverlay !== null,
          x: window.__qordEditor.edl.overlays[0].x, y: window.__qordEditor.edl.overlays[0].y,
          pos: window.__qordEditor.clock.position,
        })`);
        console.log(`    rotate diag: ${diag} (grab at ${hx.toFixed(1)},${hy.toFixed(1)} → ${tx.toFixed(1)},${ty.toFixed(1)})`);
      }
      check(Math.abs(rot - 45) < 8, `rotation handle sets degrees (got ${rot.toFixed(1)})`);
    }
    await shot(ws, '4-rotated');

    // Size: the handle sits at the rotated bottom-right corner; drag it
    // outward and the font grows. Compute the handle in page coordinates
    // from the overlay's live bounds math (mirror of handlePoints).
    {
      const before = await ws.evaluate(`window.__qordEditor.edl.overlays[0].fontSize ?? 24`) as number;
      const h = JSON.parse((await ws.evaluate(`JSON.stringify(window.__qordEditor.overlayHandles().size)`)) as string) as { x: number; y: number };
      const a = JSON.parse(await ws.evaluate(`JSON.stringify(window.__eh.anchor())`) as string) as { x: number; y: number };
      const dx = h.x - a.x;
      const dy = h.y - a.y;
      await ws.evaluate(`window.__eh.drag(${h.x}, ${h.y}, ${a.x + dx * 2}, ${a.y + dy * 2}); true`);
      const after = await ws.evaluate(`window.__qordEditor.edl.overlays[0].fontSize ?? 24`) as number;
      check(after > before * 1.5, `size handle grows the font (${before} → ${after})`);
    }
    await shot(ws, '5-sized');

    // Escape deselects; Delete removes (no segment selected).
    await ws.evaluate(`window.__eh.key('Escape'); true`);
    check(await ws.evaluate(`window.__qordEditor.selectedOverlay === null`) === true, 'Escape deselects');
    await ws.evaluate(`window.__eh.key('Delete'); true`);
    check(await ws.evaluate(`window.__qordEditor.edl.overlays.length === 1`) === true,
      'Delete with no selection removes nothing');
    // Re-select via the panel row, then Delete removes the overlay.
    await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row').click(); true`);
    await ws.evaluate(`window.__eh.key('Delete'); true`);
    check(await ws.evaluate(`window.__qordEditor.edl.overlays.length === 0`) === true,
      'Delete removes the selected overlay');
    await shot(ws, '6-removed');

    // --- filmstrip styling (phase 4): a video-lane segment block shows
    // rounded corners, a border, and the dark bottom gradient under the
    // label (thumbnail content needs a probed source; the styling is on
    // the block itself). Re-add an overlay first so the stage has content.
    await ws.evaluate(`(() => {
      const edl = window.__qordEditor.edl;
      edl.segments.push({
        lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 1 },
        fromUs: 0, toUs: 3_000_000, startUs: 0,
      });
      return true;
    })()`);
    // Re-render through the page's own rebuild hook.
    await ws.evaluate(`window.__qordEditor.rebuild(true); true`);
    await new Promise((r) => setTimeout(r, 300));
    const blockStyled = JSON.parse((await ws.evaluate(`(() => {
      const block = document.querySelector('.lane .block');
      if (!block) return JSON.stringify({ found: false });
      const cs = getComputedStyle(block);
      const grad = getComputedStyle(block, '::before');
      return JSON.stringify({
        found: true,
        radius: cs.borderRadius,
        border: cs.borderTopWidth,
        gradient: grad.backgroundImage.includes('gradient'),
      });
    })()`)) as string) as { found: boolean; radius: string; border: string; gradient: boolean };
    if (!blockStyled.found) {
      const diag = await ws.evaluate(`JSON.stringify({
        blocks: document.querySelectorAll('.block').length,
        lanes: document.querySelectorAll('.lane').length,
        segs: window.__qordEditor.edl.segments.length,
        lanesEdl: window.__qordEditor.edl.lanes,
        err: document.querySelector('.error')?.textContent ?? null,
      })`);
      console.log(`    filmstrip diag: ${diag}`);
    }
    check(blockStyled.found === true, 'segment block rendered');
    check(blockStyled.found && blockStyled.radius !== '0px' && blockStyled.border !== '0px'
      && blockStyled.gradient === true,
      `block styling: radius ${blockStyled.radius}, border ${blockStyled.border}, gradient ${blockStyled.gradient}`);
    await shot(ws, '7-filmstrip');

    ws.close();
  } finally {
    chrome.kill();
  }

  console.log(failures === 0 ? 'EDITOR HANDLES GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('editor handles gate failed:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
