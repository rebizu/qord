// M3 gate: screen share at the wire level (spec: text readable at the low
// rung under 300 kbps). A node "sharer" publishes a synthetic text pattern
// through the real screen text preset — screenRungSpecs rung 2 = 50% linear
// scale of the capped capture, quality 80, sRGB, 10 fps, 1 s keyframes via
// the SimulcastRouter — as kind=screen publications through the live SFU.
// Two node viewers subscribe rung 2 under a 300 kbps token-bucket shaper,
// decode live frames (CONFIG-init QovStreamingDecoder) and judge
// readability by MAE on the text region; the sharer observes the VIEWERS
// count going 1 → 2 → 0. Run: pnpm --filter @qord/gate m3 -- <textToken>
import { SfuConnection, Verbs } from '@qord/protocol';
import type { ServerEvent } from '@qord/protocol';
import { QovEncoder, QovStreamSender, QovStreamReceiver, QovStreamingDecoder } from '@qord/qov';
import { SimulcastRouter, screenRungSpecs, SCREEN_PRESET, type ScreenRungSpec } from '@qord/voice';

// Port overridable: the owner's live instance commonly holds 8080
// (deploy compose), and probes must never run against it.
const WS_URL = `ws://127.0.0.1:${process.env.QORD_M3_PORT ?? '8080'}/ws`;
const TEXT_TOKEN = process.argv[2] ?? '';
const CAPTURE_W = 1280; // under the 1920×1080 cap: rung1 720p, rung2 640×360
const CAPTURE_H = 720;
const RUN_MS = 9000;
const BUDGET_BYTES_PER_S = 300_000 / 8; // the wire gate budget: 300 kbps

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

// --- 5×7 bitmap font: the synthetic screen content is real text ----------
const FONT: Record<string, string[]> = {
  Q: ['.###.', '#...#', '#...#', '#...#', '#..#.', '#.##.', '.###.'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  '3': ['####.', '....#', '....#', '..##.', '....#', '....#', '####.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
};
const HEADLINE = 'QORD M3';

interface TextRegion { x0: number; y0: number; x1: number; y1: number }

/**
 * Renders the screen content at an arbitrary rung size: dark background,
 * white 5×7 headline (the readability subject), plus a cursor block on a
 * second row that steps with `step` so P-frames carry real change like a
 * live screen would. The headline region is static — the MAE reference.
 */
function renderScreen(w: number, h: number, step: number): { px: Uint8ClampedArray; region: TextRegion } {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  const fill = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        px[i] = v; px[i + 1] = v; px[i + 2] = v;
      }
    }
  };
  fill(0, 0, w, h, 28); // background

  const cell = Math.max(4, Math.floor(h / 30)); // glyph pixel size
  const glyphW = 5 * cell + cell;
  const x0 = Math.floor(w * 0.06);
  const y0 = Math.floor(h * 0.2);
  for (let g = 0; g < HEADLINE.length; g++) {
    const glyph = FONT[HEADLINE[g]!]!;
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r]![c] === '#') {
          fill(x0 + g * glyphW + c * cell, y0 + r * cell,
            x0 + g * glyphW + (c + 1) * cell, y0 + (r + 1) * cell, 240);
        }
      }
    }
  }
  const region: TextRegion = { x0, y0, x1: x0 + HEADLINE.length * glyphW, y1: y0 + 7 * cell };

  // Cursor row: a block stepping right — outside the MAE region.
  const cursorW = cell * 4;
  const cursorY = y0 + 10 * cell;
  const cx = Math.floor((step * cell * 2) % Math.max(1, w - cursorW));
  fill(cx, cursorY, cx + cursorW, cursorY + 2 * cell, 200);
  return { px, region };
}

function meanAbsError(a: Uint8ClampedArray, b: Uint8ClampedArray, w: number, region: TextRegion): number {
  let sum = 0;
  let n = 0;
  for (let y = region.y0; y < region.y1; y++) {
    for (let x = region.x0; x < region.x1; x++) {
      const i = (y * w + x) * 4;
      sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n += 3;
    }
  }
  return n === 0 ? 255 : sum / n;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

function writeVideoEnvelope(sid: number, packet: Uint8Array): ArrayBuffer {
  const envelope = new Uint8Array(2 + packet.length);
  envelope[0] = sid;
  envelope[1] = 0; // video media type
  envelope.set(packet, 2);
  return envelope.buffer;
}

/** Publishes with retry-until-free sid, awaiting the OK/ERR reply. */
async function publish(conn: SfuConnection, media: 'video', rung: 1 | 2, kind: 'screen'): Promise<number> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const sid = 1 + Math.floor(Math.random() * 250);
    const reply = await new Promise<ServerEvent>((resolve) => {
      const off = conn.events.add((ev) => {
        if (ev.kind !== 'ok' && ev.kind !== 'err') return;
        off();
        resolve(ev);
      });
      conn.send(Verbs.publish(sid, media, rung, kind));
    });
    if (reply.kind === 'ok') return sid;
  }
  throw new Error('could not allocate a free sid');
}

async function runSharer(token: string, onRung2Sid: (sid: number) => void): Promise<number[]> {
  const conn = new SfuConnection({ url: WS_URL, room: 'vc:general', name: 'sharer', token });
  const events: ServerEvent[] = [];
  conn.events.add((ev) => events.push(ev));
  await conn.connect();

  const sid1 = await publish(conn, 'video', 1, 'screen');
  const sid2 = await publish(conn, 'video', 2, 'screen');
  onRung2Sid(sid2);

  const specs = screenRungSpecs(CAPTURE_W, CAPTURE_H);
  const sids: Record<1 | 2, number> = { 1: sid1, 2: sid2 };
  const pipelines: Partial<Record<1 | 2, { enc: QovEncoder; header: string }>> = {};
  for (const spec of specs as ScreenRungSpec[]) {
    const enc = new QovEncoder(
      spec.width, spec.height, spec.fpsCap, 1,
      0x04 /* has index */, 0x10 /* sRGB direct */, true, spec.quality,
      undefined, 0, 0, false, false,
    );
    enc.writeHeader();
    const header = toBase64(enc.headerBytes());
    const stream = new QovStreamSender((p) => conn.sendMedia(writeVideoEnvelope(sids[spec.rung], p)));
    enc.onChunk = (chunk) => stream.sendChunk(chunk, false);
    conn.send(Verbs.config(sids[spec.rung], header));
    pipelines[spec.rung] = { enc, header };
  }

  const router = new SimulcastRouter({ keyframeIntervalMs: SCREEN_PRESET.keyframeIntervalMs });
  let step = 0;
  router.onFrame = (rung, _frameId, isKeyframe) => {
    const pipeline = pipelines[rung]!;
    const spec = rung === 1 ? specs[0] : specs[1];
    const frame = renderScreen(spec.width, spec.height, step);
    const ts = step * 100_000; // µs at the 10 fps cap
    if (isKeyframe) pipeline.enc.encodeKeyframe(frame.px, ts);
    else pipeline.enc.encodePFrame(frame.px, ts);
  };
  router.onKeyframe = (rung, frameId) => {
    const pipeline = pipelines[rung]!;
    conn.send(Verbs.config(sids[rung], pipeline.header)); // idempotent re-send
    conn.send(Verbs.keyframe(sids[rung], frameId));
  };

  const minFrameMs = Math.round(1000 / SCREEN_PRESET.fpsCap);
  const started = Date.now();
  while (Date.now() - started < RUN_MS) {
    await new Promise((r) => setTimeout(r, minFrameMs));
    router.push(Date.now() - started);
    step++;
  }
  conn.send(Verbs.unpublish(sid1));
  conn.send(Verbs.unpublish(sid2));
  // Stay connected long enough to observe the viewers' byes dropping the
  // count to 0 (the disconnect unsubscribe path).
  await new Promise((r) => setTimeout(r, 2500));
  conn.send(Verbs.bye());

  return events
    .filter((ev) => ev.kind === 'viewers' && ev.sid === sid2)
    .map((ev) => (ev as { kind: 'viewers'; sid: number; count: number }).count);
}

interface ViewerResult {
  publishedKinds: string[]; // pubKind values seen on the sharer's PUBLISHED lines
  pubsEntries: string[];
  packets: number;
  dropped: number;
  decoded: number;
  worstMae: number;
  bytesPerSecond: number;
}

async function runViewer(name: string, token: string, rung2Sid: Promise<number>, mode: 'live' | 'backfill'): Promise<ViewerResult> {
  const result: ViewerResult = {
    publishedKinds: [], pubsEntries: [], packets: 0, dropped: 0, decoded: 0,
    worstMae: 0, bytesPerSecond: 0,
  };
  if (mode === 'backfill') await new Promise((r) => setTimeout(r, 1500)); // join after PUBLISHED

  const conn = new SfuConnection({ url: WS_URL, room: 'vc:general', name, token });
  await conn.connect();

  const spec = screenRungSpecs(CAPTURE_W, CAPTURE_H)[1];
  const reference = renderScreen(spec.width, spec.height, 0);

  let sid = -1;
  let decoder: QovStreamingDecoder | null = null;
  const buffer = new Uint8Array(32 << 20);
  let writePos = 0;
  let decoding: Promise<void> = Promise.resolve();
  // Chunks that arrive before the CONFIG header (the keyframe media is sent
  // in the same tick as its CONFIG line, just ahead of it) are held here and
  // flushed after the header — they are the decoder's first GOP.
  let pendingChunks: Uint8Array[] = [];

  const appendChunk = (chunk: Uint8Array): void => {
    if (writePos + chunk.length > buffer.length) return;
    buffer.set(chunk, writePos);
    writePos += chunk.length;
    decoding = decoding.then(async () => {
      if (!decoder) return;
      await decoder.extendIndex();
      while (result.decoded < decoder.frameCount) {
        const frame = await decoder.decodeFrame(result.decoded);
        if (!frame) break;
        result.decoded++;
        const mae = meanAbsError(frame.pixels, reference.px, spec.width, reference.region);
        if (mae > result.worstMae) result.worstMae = mae;
        if (result.decoded <= 3 || result.decoded % 20 === 0) {
          const fw = (frame as { width?: number }).width;
          const fh = (frame as { height?: number }).height;
          console.log(`[mae] frame ${result.decoded}: ${mae.toFixed(1)} (dims ${fw ?? '?'}x${fh ?? '?'}, expected ${spec.width}x${spec.height})`);
        }
      }
    });
  };

  conn.events.add((ev) => {
    if (ev.kind === 'published' && ev.name === 'sharer' && ev.media === 'video') {
      result.publishedKinds.push(ev.pubKind ?? 'none');
    }
    if (ev.kind === 'pubs') {
      for (const entry of ev.entries) {
        if (entry.name === 'sharer' && entry.media === 'video') {
          result.pubsEntries.push(`${entry.name}:${entry.sid}:${entry.media}:${entry.rung}:${entry.kind}`);
        }
      }
    }
    // QOV-S §2.1: the file header rides CONFIG (base64), re-sent per keyframe;
    // it initializes the live decoder's buffer before any media chunk.
    if (ev.kind === 'config' && ev.sid === sid && !decoder) {
      const header = Uint8Array.from(atob(ev.base64), (c) => c.charCodeAt(0));
      buffer.set(header, 0);
      writePos = header.length;
      const source = {
        read: async (offset: number, length: number) => buffer.subarray(offset, offset + length),
        isAvailable: (offset: number, length: number) => offset + length <= writePos,
        getSize: () => null,
        getLoadedSize: () => writePos,
      };
      decoder = new QovStreamingDecoder(source);
      void decoder.parseHeader();
      const held = pendingChunks;
      pendingChunks = [];
      for (const chunk of held) appendChunk(chunk);
    }
  });

  // Reassembly: QOVP transport packets → QovStreamReceiver → QOV chunks
  // appended to the decoder buffer (same as the browser receiver, which
  // also holds pre-CONFIG packets instead of dropping them).
  const receiver = new QovStreamReceiver(
    (chunk) => {
      if (!decoder) {
        pendingChunks.push(chunk);
        return;
      }
      appendChunk(chunk);
    },
    () => {},
    { frameIntervalMs: 100 }, // the 10 fps screen cadence
  );
  receiver.start();

  // 300 kbps token bucket (1 s burst): packets beyond budget are lost.
  let tokens = BUDGET_BYTES_PER_S;
  let lastRefill = Date.now();
  let receivedBytes = 0;
  conn.media.add((data) => {
    const bytes = new Uint8Array(data);
    if (bytes.length < 2 || bytes[1] !== 0 || bytes[0] !== sid) return;
    const now = Date.now();
    tokens = Math.min(BUDGET_BYTES_PER_S, tokens + ((now - lastRefill) / 1000) * BUDGET_BYTES_PER_S);
    lastRefill = now;
    if (bytes.length > tokens) {
      result.dropped++;
      return;
    }
    tokens -= bytes.length;
    result.packets++;
    receivedBytes += bytes.length;
    receiver.handlePacket(bytes.subarray(2));
  });

  sid = await rung2Sid;
  conn.send(Verbs.subscribe(sid, 2));

  const started = Date.now();
  // The backfill viewer leaves ~2 s earlier so its BYE lands while the
  // share is still live — the disconnect path must drop the count to 0
  // before the sharer unpublishes.
  await new Promise((r) => setTimeout(r, mode === 'backfill' ? RUN_MS - 2500 : RUN_MS - 500));
  await decoding;
  await new Promise((r) => setTimeout(r, 200));
  result.bytesPerSecond = Math.round(receivedBytes / ((Date.now() - started) / 1000));

  conn.send(Verbs.report(sid, (100 * result.dropped) / Math.max(1, result.packets + result.dropped), 45000, 120));
  conn.send(Verbs.bye());
  return result;
}

async function main(): Promise<void> {
  console.log('M3 gate: screen share wire (text preset, 300 kbps rung 2, VIEWERS)');
  if (!TEXT_TOKEN) {
    console.log('FAIL  usage: node m3_screen.cjs <textToken>  (SFU must be running on 8080)');
    process.exit(1);
  }

  // TOKEN handoff into the voice room via the text room.
  const text = new SfuConnection({ url: WS_URL, room: 'general', name: 'probe', token: TEXT_TOKEN });
  await text.connect();
  const token = await new Promise<string>((resolve) => {
    const off = text.events.add((ev) => ev.kind === 'token' && (off(), resolve(ev.token)));
    text.send(Verbs.token('vc:general'));
  });
  text.send(Verbs.bye());

  let resolveRung2Sid: (sid: number) => void = () => {};
  const rung2Sid = new Promise<number>((resolve) => { resolveRung2Sid = resolve; });

  const viewer1P = runViewer('viewer1', token, rung2Sid, 'live');
  const viewer2P = runViewer('viewer2', token, rung2Sid, 'backfill');
  await new Promise((r) => setTimeout(r, 800)); // viewers joined before publish
  const viewersCounts = await runSharer(token, resolveRung2Sid);
  const v1 = await viewer1P;
  const v2 = await viewer2P;

  // --- two rungs, kind=screen, both discovery paths
  check(v1.publishedKinds.length >= 2 && v1.publishedKinds.every((k) => k === 'screen'),
    `both screen rungs announced kind=screen (saw ${v1.publishedKinds.join(',')})`);
  check(v2.pubsEntries.some((e) => e.endsWith(':video:2:screen')),
    `viewer2 backfilled PUBS screen entry (${v2.pubsEntries.join(' ')})`);

  // --- VIEWERS 1 → 2 → 0 at the sharer
  check(viewersCounts.includes(1), `VIEWERS count reached 1 (saw ${viewersCounts.join(',')})`);
  check(viewersCounts.includes(2), `VIEWERS count reached 2 (saw ${viewersCounts.join(',')})`);
  check(viewersCounts.includes(0), `VIEWERS fell back to 0 on leave (saw ${viewersCounts.join(',')})`);

  // --- rung 2 under the 300 kbps budget, decoded, readable
  check(v1.packets > 20, `viewer1 received rung-2 media packets (got ${v1.packets}, dropped ${v1.dropped})`);
  check(v1.bytesPerSecond > 0 && v1.bytesPerSecond <= BUDGET_BYTES_PER_S,
    `rung-2 stream fits 300 kbps (measured ${v1.bytesPerSecond} B/s ≤ ${BUDGET_BYTES_PER_S})`);
  check(v1.decoded >= 15, `viewer1 decoded live frames (got ${v1.decoded})`);
  check(v1.worstMae < 30, `text region readable at rung 2 (worst MAE ${v1.worstMae.toFixed(1)} < 30)`);

  console.log(failures === 0 ? 'SCREEN WIRE GATE GREEN' : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

declare const process: { exit(code?: number): never };
void main();
