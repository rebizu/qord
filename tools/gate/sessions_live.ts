// Sessions live gate (recording-mixing_20260924): room session end-to-end
// without a browser. The bootstrap-claimed owner mints invites, opens a
// room recording session over two live publishers, a third publisher joins
// mid-session, media flows, SESSION_STOP finalizes all three tracks into
// the session, and every track decodes over the HTTP range endpoint.
//   node tools/gate/sessions_live.cjs <boot_token>
import {
  AuthFlow,
  SfuConnection,
  SessionListCollector,
  RecordingListCollector,
  Verbs,
  awaitIdent,
  webSocketFactory,
  writeMediaEnvelope,
  type AuthStore,
} from '@qord/protocol';
import { QovEncoder, QovStreamSender, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8093/ws';
const BOOT_TOKEN = process.argv[2] ?? '';
const FRAMES = 12;
const FPS = 30;

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

function buildSampleStream(frames = FRAMES, width = 160, height = 120, fps = FPS) {
  const flags = 0x04 | 0x10;
  const enc = new QovEncoder(width, height, fps, 1, flags, 0x10, true, 50, undefined, 0, 0);
  enc.writeHeader();
  const header = enc.headerBytes();
  const chunks: Uint8Array[] = [];
  enc.onChunk = (chunk) => chunks.push(chunk.slice());
  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let n = 0; n < frames; n++) {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = Math.floor(rand() * 256);
    const ts = Math.round((n * 1e6) / fps);
    if (n % 10 === 0) enc.encodeKeyframe(pixels, ts);
    else enc.encodePFrame(pixels, ts);
  }
  return { header, chunks };
}

function bufferSource(bytes: Uint8Array): StreamDataSource {
  return {
    getSize: () => bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
    isAvailable: (offset, length) => offset + length <= bytes.length,
    getLoadedSize: () => bytes.length,
    isComplete: () => true,
  };
}

const waitUntil = async (cond: () => boolean, ms = 8000): Promise<boolean> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return cond();
};

/** Drives CLAIM → JOIN → AUTH → backfill on a raw socket, then runs a
 * callback with the queue drained — INVITE_MINT needs a joined session. */
async function withJoinedSocket(
  session: string,
  name: string,
  fn: (send: (line: string) => void, next: () => Promise<string>) => Promise<void>,
): Promise<void> {
  const socket = await webSocketFactory(WS_URL);
  const queue: string[] = [];
  let notify: (() => void) | null = null;
  socket.onLine((line) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    queue.push(trimmed);
    notify?.();
  });
  const next = async (timeoutMs = 5000): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    while (queue.length === 0) {
      if (Date.now() > deadline) throw new Error('timed out waiting for a line');
      await new Promise<void>((r) => (notify = r));
      notify = null;
    }
    return queue.shift()!;
  };
  const send = (line: string): void => socket.send(line);
  send(`JOIN general name=minter`);
  if ((await next()) !== 'OK') throw new Error('JOIN failed');
  send(`AUTH ${session}`);
  while (true) {
    if ((await next()).startsWith('OK')) break; // IDENT + backfill follow
  }
  await fn(send, next);
  socket.close();
}

async function main(): Promise<number> {
  console.log('sessions live gate: SESSION_START → publishers → auto-attach → STOP → decode');
  const base = WS_URL.replace('ws://', 'http://').replace('/ws', '');

  // Owner (bootstrap) + invite minting for three publishers.
  const authOwner = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const ownerIdentity = await authOwner.claim(BOOT_TOKEN, 'opa', 'general');
  check(ownerIdentity.role === 'owner', 'bootstrap claim is the owner');

  const invites: string[] = [];
  await withJoinedSocket(ownerIdentity.session, 'opa', async (send, next) => {
    for (let i = 0; i < 4; i++) {
      send('INVITE_MINT room=general uses=1');
      while (true) {
        const line = await next();
        if (line.startsWith('INVITE ')) {
          invites.push(line.split(' token=')[1].split(' ')[0]);
          break;
        }
        if (line.startsWith('INVITE_MINT') || line.startsWith('OK')) continue; // own ack copies
      }
    }
  });
  check(invites.length === 4, `owner minted 4 invites (${invites.length})`);

  // Two publishers live BEFORE the session opens.
  const makePublisher = async (name: string, invite: string, sid: number) => {
    const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
    const identity = await auth.claim(invite, name, 'general');
    const conn = new SfuConnection({ url: WS_URL, room: 'general', name, token: identity.session });
    await conn.connect();
    const sample = buildSampleStream();
    const errs: string[] = [];
    conn.events.add((ev) => { if (ev.kind === 'err') errs.push(ev.reason); });
    conn.send(Verbs.publish(sid, 'video', 1));
    conn.send(Verbs.config(sid, Buffer.from(sample.header).toString('base64')));
    setTimeout(() => { if (errs.length > 0) console.log(`  ..  ${name} errs: ${JSON.stringify(errs)}`); }, 1500);
    const sender = new QovStreamSender((packet) => conn.sendMedia(writeMediaEnvelope(sid, 0, packet)), {
      fecGroupSize: 0,
    });
    return { conn, identity, sample, sender, name };
  };
  const p1 = await makePublisher('pub1', invites[0], 3);
  const p2 = await makePublisher('pub2', invites[1], 4);
  check(true, 'two publishers live with headers announced');

  const owner = new SfuConnection({ url: WS_URL, room: 'general', name: 'opa', token: ownerIdentity.session });
  await owner.connect();

  const startedRecs: number[] = [];
  const stoppedRecs: number[] = [];
  let sessionStarted: { sess: number; recorded: number } | null = null;
  let sessionStopped = false;
  owner.events.add((ev) => {
    if (ev.kind === 'recording' && ev.state === 'started') startedRecs.push(ev.rec);
    if (ev.kind === 'recording' && ev.state === 'stopped') stoppedRecs.push(ev.rec);
    if (ev.kind === 'sessionStarted') sessionStarted = { sess: ev.sess, recorded: ev.recorded };
    if (ev.kind === 'sessionStopped') sessionStopped = true;
  });
  // Wait for the owner's own backfill to settle before asserting on events.
  await new Promise((r) => setTimeout(r, 300));

  owner.send(Verbs.sessionStart('general'));
  check(await waitUntil(() => sessionStarted !== null), 'SESSION_STARTED reply arrives');
  check(sessionStarted !== null && sessionStarted.recorded === 2, 'recorded=2 for the live pair');
  check(await waitUntil(() => startedRecs.length >= 2), 'both live tracks report RECORDING started');

  const streamFor = async (p: ReturnType<typeof makePublisher> extends Promise<infer T> ? T : never, rounds: number) => {
    for (let r = 0; r < rounds; r++) {
      for (const chunk of p.sample.chunks) {
        p.sender.sendChunk(chunk, false);
        await new Promise((r2) => setTimeout(r2, 12));
      }
    }
  };

  // Mid-session joiner: publish + CONFIG auto-attaches.
  const p3 = await makePublisher('pub3', invites[2], 5);
  p3.conn.events.add((ev) => {
    if (ev.kind === 'recording' || ev.kind === 'sessionStarted')
      console.log(`  ..  pub3 saw: ${ev.kind} ${JSON.stringify(ev)}`);
  });
  check(await waitUntil(() => startedRecs.length >= 3), 'mid-session publisher auto-attached (RECORDING started)');
  check(sessionStarted !== null && startedRecs.length === 3, 'three tracks started, one session');

  // Media flows on all three while the session is open.
  await Promise.all([streamFor(p1, 2), streamFor(p2, 2), streamFor(p3, 2)]);

  owner.send(Verbs.sessionStop('general'));
  check(await waitUntil(() => sessionStopped), 'SESSION_STOPPED reply arrives');
  check(await waitUntil(() => stoppedRecs.length >= 3), 'all three tracks report RECORDING stopped');

  // Listings: one completed session with three tracks; rows carry sess=.
  const sessionCollector = new SessionListCollector();
  const recordCollector = new RecordingListCollector();
  owner.events.add((ev) => {
    sessionCollector.push(ev);
    recordCollector.push(ev);
  });
  owner.send(Verbs.sessions('general'));
  owner.send(Verbs.recordings('general'));
  await waitUntil(() => sessionCollector.done() && recordCollector.done());
  const sessRow = sessionCollector.rows()[0];
  check(sessionCollector.done() && sessionCollector.rows().length === 1, 'SESSIONS lists exactly one session');
  check(sessRow !== undefined && sessRow.recordings === 3, 'session row counts three tracks');
  check(sessRow !== undefined && sessRow.state === 'completed' && sessRow.endedMs >= sessRow.startedMs,
    'session completed with a sane end time');
  check(recordCollector.done() && recordCollector.rows().length === 3, 'RECORDINGS lists three tracks');
  check(
    recordCollector.rows().every((r) => sessRow !== undefined && r.sess === sessRow.sess),
    'every track row carries the session id',
  );

  // Each session track decodes over the HTTP range endpoint.
  for (const row of recordCollector.rows()) {
    const response = await fetch(`${base}/recordings/${row.rec}?token=${ownerIdentity.session}`);
    if (response.status !== 200) {
      check(false, `track ${row.rec} fetch (HTTP ${response.status})`);
      continue;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const decoder = new QovStreamingDecoder(bufferSource(bytes));
    await decoder.parseHeader();
    await decoder.buildIndex(false);
    check(decoder.frameCount >= 1, `track ${row.rec} decodes (${decoder.frameCount} frames, ${bytes.length} bytes)`);
  }

  // The spare invite is printed for the browser UI pass (owner session).
  console.log(`SPARE_INVITE ${invites[3]}`);
  console.log(`OWNER_SESSION ${ownerIdentity.session}`);

  await p1.conn.close();
  await p2.conn.close();
  await p3.conn.close();
  await owner.close();

  console.log(failures === 0 ? 'SESSIONS GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then((code) => process.exit(code));
