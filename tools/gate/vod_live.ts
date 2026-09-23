// VOD completion live driver (vod-completion_20260923 phase 3/4): claims two
// members, publishes a real encoded stream, starts a recording, streams 20
// frames, pauses (window for the browser to open watch-live and see growth),
// streams 40 more, then holds until killed — the disconnect auto-finalizes
// the recording (RECORDING stopped) and the browser should show the handoff.
//
//   node tools/gate/vod_live.cjs <boot_token> <invite_token>
// prints: PUBLISHER_SESSION ses_… / OWNER_SESSION ses_… / LIVE rec=…
import { AuthFlow, SfuConnection, Verbs, awaitIdent, webSocketFactory, writeMediaEnvelope, type AuthStore } from '@qord/protocol';
import { QovEncoder, QovStreamSender } from '@qord/qov';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const BOOT = process.argv[2] ?? '';
const INVITE = process.argv[3] ?? '';

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

function buildStream(frames: number, width = 160, height = 120, fps = 30) {
  const flags = 0x04 | 0x10;
  const enc = new QovEncoder(width, height, fps, 1, flags, 0x10, true, 50, undefined, 0, 0);
  enc.writeHeader();
  const header = enc.headerBytes();
  const chunks: Uint8Array[] = [];
  enc.onChunk = (chunk) => chunks.push(chunk.slice());
  let seed = 987654;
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
  const authPublisher = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const publisherIdentity = await authPublisher.claim(INVITE, 'publisher', 'general');
  // The bootstrap token is one-shot: later runs pass a live owner session
  // (ses_…) instead — an already-redeemed bootstrap rejects with invalid.
  const ownerSession = BOOT.startsWith('ses_')
    ? BOOT
    : (await new AuthFlow(memoryStore, webSocketFactory, WS_URL).claim(BOOT, 'opa', 'general')).session;

  const publisher = new SfuConnection({ url: WS_URL, room: 'general', name: 'publisher', token: publisherIdentity.session });
  const identA = awaitIdent(publisher);
  await publisher.connect();
  if ((await identA)?.role !== 'member') throw new Error('publisher auth failed');
  const owner = new SfuConnection({ url: WS_URL, room: 'general', name: 'opa', token: ownerSession });
  await owner.connect();

  console.log(`PUBLISHER_SESSION ${publisherIdentity.session}`);
  console.log(`OWNER_SESSION ${ownerSession}`);

  publisher.send(Verbs.publish(3, 'video', 1));
  const sample = buildStream(60);
  publisher.send(Verbs.config(3, Buffer.from(sample.header).toString('base64')));
  const sender = new QovStreamSender((packet) => publisher.sendMedia(writeMediaEnvelope(3, 0, packet)), { fecGroupSize: 0 });

  let recId = -1;
  owner.events.add((ev) => {
    if (ev.kind === 'recording' && ev.state === 'started') {
      recId = ev.rec;
      console.log(`LIVE rec=${ev.rec}`);
    }
  });
  owner.send(Verbs.recordStart(3));
  const deadline = Date.now() + 5000;
  while (recId < 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));

  const pace = async (chunks: Uint8Array[]) => {
    for (const chunk of chunks) {
      sender.sendChunk(chunk, false);
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  await pace(sample.chunks.slice(0, 20));
  console.log('PHASE first-20-done (watch-live window opens)');
  await new Promise((r) => setTimeout(r, 60000));
  await pace(sample.chunks.slice(20));
  console.log('PHASE all-60-streamed (holding until killed)');
  // Hold with a live handle: an unresolved promise alone leaves Node's event
  // loop empty and the process exits, finalizing the recording early.
  await new Promise(() => setInterval(() => {}, 1 << 30));
}

void main().catch((e) => {
  console.error('driver failed:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
