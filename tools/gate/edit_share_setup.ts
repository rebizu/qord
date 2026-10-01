// Live-pass setup for edit sharing (editor-share-mix_20261001 phase 2):
// claims the owner, records a short synthetic video via a publisher
// (m4_record's stream shape), creates an edit over it, mints the share,
// and claims the member/outsider sessions a browser pass needs. Prints one
// JSON line with everything the driver requires. Run against a FRESH
// server (bootstrap token unspent); bundle with esbuild like the gates.
//   node edit_share_setup.cjs <boot_token>
import { AuthFlow, SfuConnection, Verbs, webSocketFactory, writeMediaEnvelope, type AuthStore } from '@qord/protocol';
import { QovEncoder, QovStreamSender } from '@qord/qov';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:5972/ws';
const BOOT_TOKEN = process.argv[2] ?? '';
const FRAMES = 12;

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

function fail(msg: string): never {
  console.error(`SETUP FAIL: ${msg}`);
  process.exit(1);
}

async function waitUntil(cond: () => boolean, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

function buildSampleStream(frames = FRAMES, width = 160, height = 120, fps = 30) {
  const flags = 0x04 | 0x10; // HAS_INDEX | INTRA_REFRESH (selftest pattern)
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

async function main(): Promise<void> {
  const base = WS_URL.replace('ws://', 'http://').replace('/ws', '');

  console.error('setup: claiming owner');
  const authOwner = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await authOwner.claim(BOOT_TOKEN, 'opa', 'general');
  const ownerConn = new SfuConnection({ url: WS_URL, room: 'general', name: 'opa', token: owner.session });
  await ownerConn.connect();

  // Invites: general (publisher + member claims) and Lounge (outsider).
  const mintInvite = (room: string): Promise<string> => new Promise((resolve) => {
    const timer = setTimeout(() => fail(`invite mint timeout for ${room}`), 8000);
    ownerConn.events.add((ev: { kind: string; token?: string }) => {
      if (ev.kind === 'invite' && ev.token) {
        clearTimeout(timer);
        resolve(ev.token);
      }
    });
    ownerConn.send(Verbs.inviteMint(room, 10));
  });
  console.error('setup: minting invites');
  const invGeneral = await mintInvite('general');
  const invLounge = await mintInvite('Lounge');

  // Publisher records a short synthetic clip (the playback payload).
  console.error('setup: claiming publisher');
  const authPub = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const publisher = await authPub.claim(invGeneral, 'publisher', 'general');
  const pubConn = new SfuConnection({ url: WS_URL, room: 'general', name: 'publisher', token: publisher.session });
  await pubConn.connect();

  console.error('setup: publisher connected, arming recorder');
  let recId = -1;
  let published = false;
  const sawPublish = new Promise<void>((resolve) => {
    ownerConn.events.add((ev: { kind: string; state?: string; rec?: number; sid?: number }) => {
      console.error(`  owner-ev: ${JSON.stringify(ev).slice(0, 140)}`);
      if (ev.kind === 'published' && ev.sid === 3 && !published) {
        published = true;
        resolve();
      }
      if (ev.kind === 'recording' && ev.state === 'stopped' && ev.rec) recId = ev.rec;
    });
  });

  const sample = buildSampleStream();
  pubConn.send(Verbs.publish(3, 'video', 1));
  pubConn.send(Verbs.config(3, Buffer.from(sample.header).toString('base64')));
  const sender = new QovStreamSender((packet) => pubConn.sendMedia(writeMediaEnvelope(3, 0, packet)), { fecGroupSize: 0 });
  console.error('setup: recording');
  await sawPublish;
  ownerConn.send(Verbs.recordStart(3));
  for (const chunk of sample.chunks) {
    sender.sendChunk(chunk, false);
    await new Promise((r) => setTimeout(r, 15));
  }
  ownerConn.send(Verbs.recordStop(3));
  console.error('setup: stopping record');
  await waitUntil(() => recId > 0);
  console.error(`setup: rec ${recId} stopped`);

  // Audio recording (editor-share-mix_20261001 phase 4): a QOA synth tone
  // on an audio sid — the bot play() shape (audio mediaType 1 envelopes).
  let recAudio = -1;
  const sawAudioPublish = new Promise<void>((resolve) => {
    ownerConn.events.add((ev: { kind: string; sid?: number }) => {
      if (ev.kind === 'published' && ev.sid === 4) resolve();
    });
  });
  ownerConn.events.add((ev: { kind: string; state?: string; rec?: number }) => {
    if (ev.kind === 'recording' && ev.state === 'stopped' && ev.rec && recAudio === -1) recAudio = ev.rec;
  });
  console.error('setup: recording audio sid');
  pubConn.send(Verbs.publish(4, 'audio'));
  const aqov = new QovEncoder(160, 120, 30, 1, 0, 0x10, false, undefined, undefined, 1, 16000, false, false);
  aqov.writeHeader();
  pubConn.send(Verbs.config(4, Buffer.from(aqov.headerBytes() as Uint8Array<ArrayBuffer>).toString('base64')));
  const asender = new QovStreamSender((packet) => pubConn.sendMedia(writeMediaEnvelope(4, 1, packet)));
  aqov.onChunk = (chunk) => asender.sendChunk(chunk, true);
  await sawAudioPublish;
  ownerConn.send(Verbs.recordStart(4));
  const frameSamples = 640;
  for (let f = 0; f < 25; f++) {
    const pcm = new Float32Array(frameSamples);
    for (let i = 0; i < frameSamples; i++) {
      pcm[i] = 0.5 * Math.sin((2 * Math.PI * 440 * ((f * frameSamples) + i)) / 16000);
    }
    aqov.encodeAudio(pcm, f * 40000);
    asender.flushAudioBatch();
    await new Promise((r) => setTimeout(r, 45));
  }
  ownerConn.send(Verbs.recordStop(4));
  await waitUntil(() => recAudio > 0);
  console.error(`setup: rec ${recAudio} (audio) stopped`);

  // The recording must serve before the edit references it.
  console.error('setup: verifying serving');
  const head = await fetch(`${base}/recordings/${recId}?token=${owner.session}`);
  if (!head.ok) fail(`recording ${recId} does not serve: ${head.status}`);

  // The edit: video lane over the recording, trimmed to the stream length.
  const edl = JSON.stringify({
    lanes: { video: 1, audio: 1 },
    segments: [{
      lane: { kind: 'video', index: 0 },
      source: { kind: 'recording', id: recId },
      fromUs: 0,
      toUs: 150000,
      startUs: 0,
    }],
  });
  console.error('setup: creating edit');
  const created = await fetch(`${base}/edits?token=${owner.session}&room=general&title=share demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: edl,
  });
  if (created.status !== 201) fail(`edit create: ${created.status}`);
  const editId = (await (created.json() as Promise<{ id: number }>)).id;

  console.error('setup: minting share');
  const minted = await fetch(`${base}/edits/${editId}/share?token=${owner.session}`, { method: 'POST' });
  if (minted.status !== 200) fail(`share mint: ${minted.status}`);
  const share = (await (minted.json() as Promise<{ share: string }>)).share;

  // Member + outsider sessions for the browser contexts.
  console.error('setup: claiming member + outsider');
  const authMember = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const member = await authMember.claim(invGeneral, 'kari', 'general');
  const authOut = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const outsider = await authOut.claim(invLounge, 'mallory', 'Lounge');

  await pubConn.close();
  await ownerConn.close();

  // Audio-only edit for the export RMS spot check.
  const createdAudio = await fetch(`${base}/edits?token=${owner.session}&room=general&title=audio demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      lanes: { video: 0, audio: 1 },
      segments: [{
        lane: { kind: 'audio', index: 0 },
        source: { kind: 'recording', id: recAudio },
        fromUs: 0,
        toUs: 1_000_000,
        startUs: 0,
      }],
    }),
  });
  if (createdAudio.status !== 201) fail(`audio edit create: ${createdAudio.status}`);
  const editId2 = (await (createdAudio.json() as Promise<{ id: number }>)).id;

  console.log(JSON.stringify({ base, editId, editId2, share, recId, recAudio, owner: owner.session, member: member.session, outsider: outsider.session }));
}

void main().then(() => process.exit(0)).catch((e) => fail(e instanceof Error ? e.message : String(e)));
