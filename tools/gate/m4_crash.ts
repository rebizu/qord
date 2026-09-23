// Crash-recovery harness for the recording self-heal (m4 review follow-up).
// Mode "crash": claim two members, start a real recording, stream enough
// frames to push chunks past the server's file buffer, then HOLD the socket
// open — the driver kills the server with SIGKILL while this sleeps, leaving
// the row orphaned in state 'recording' exactly like an unclean shutdown.
// Mode "verify": after the restart, fetch the healed recording with the
// publisher session and decode it — proves the row finalized, the file got
// its END chunk, and the surviving bytes still decode.
//
//   esbuild tools/gate/m4_crash.ts --bundle --platform=node --format=cjs \
//     --outfile=tools/gate/m4_crash.cjs --log-level=warning
//   node tools/gate/m4_crash.cjs crash <boot_token> <invite_token>
//   node tools/gate/m4_crash.cjs verify <ses_token> <rec_id>
import { AuthFlow, SfuConnection, Verbs, awaitIdent, webSocketFactory, writeMediaEnvelope, type AuthStore } from '@qord/protocol';
import { QovEncoder, QovStreamSender, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const MODE = process.argv[2] ?? '';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const memoryStore: AuthStore = {
  get: () => null,
  set: () => {},
  remove: () => {},
};

function buildSampleStream(frames: number, width = 160, height = 120, fps = 30) {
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

async function crash(bootToken: string, inviteToken: string): Promise<void> {
  const authPublisher = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const publisherIdentity = await authPublisher.claim(inviteToken, 'publisher', 'general');
  const authOwner = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const ownerIdentity = await authOwner.claim(bootToken, 'opa', 'general');
  const publisher = new SfuConnection({ url: WS_URL, room: 'general', name: 'publisher', token: publisherIdentity.session });
  const identA = awaitIdent(publisher);
  await publisher.connect();
  check((await identA)?.role === 'member', 'publisher session authenticates');

  const owner = new SfuConnection({ url: WS_URL, room: 'general', name: 'opa', token: ownerIdentity.session });
  const identB = awaitIdent(owner);
  await owner.connect();
  check((await identB)?.role === 'owner', 'owner session authenticates');

  let startedRecId = -1;
  owner.events.add((ev) => {
    if (ev.kind === 'recording' && ev.state === 'started') startedRecId = ev.rec;
  });

  publisher.send(Verbs.publish(3, 'video', 1));
  // 60 frames ≈ several KB of chunks — enough to flush the server's file
  // buffer so the crash leaves real chunks on disk, not just a 0-byte file.
  const sample = buildSampleStream(60);
  publisher.send(Verbs.config(3, Buffer.from(sample.header).toString('base64')));
  const sender = new QovStreamSender((packet) => publisher.sendMedia(writeMediaEnvelope(3, 0, packet)), { fecGroupSize: 0 });

  owner.send(Verbs.recordStart(3));
  const deadline = Date.now() + 5000;
  while (startedRecId < 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
  check(startedRecId > 0, 'recording started');

  for (const chunk of sample.chunks) {
    sender.sendChunk(chunk, false);
    await new Promise((r) => setTimeout(r, 10));
  }
  check(sample.chunks.length >= 60, `streamed ${sample.chunks.length} chunks`);

  // No RECORD_STOP, no clean close: print the state for the driver, then
  // hold until the SIGKILL lands. Socket errors from the dying server are
  // expected and ignored.
  console.log(`LIVE rec=${startedRecId}`);
  console.log(`PUBLISHER_SESSION ${publisherIdentity.session}`);
  await new Promise((r) => setTimeout(r, 20000)).catch(() => {});
}

async function verify(session: string, recId: number): Promise<number> {
  const base = WS_URL.replace('ws://', 'http://').replace('/ws', '');
  const response = await fetch(`${base}/recordings/${recId}?token=${session}`);
  check(response.status === 200, 'healed recording serves to a member session');
  const bytes = new Uint8Array(await response.arrayBuffer());
  check(bytes.length > 34, `healed file has real bytes (${bytes.length})`);
  const tail = bytes.subarray(bytes.length - 10);
  check(tail[0] === 0xff && tail.every((b, i) => i === 0 || b === 0), 'file ends with an END chunk');

  const decoder = new QovStreamingDecoder(bufferSource(bytes));
  await decoder.parseHeader();
  await decoder.buildIndex(false);
  const header = decoder.getHeader();
  check(header !== null && header.width === 160 && header.height === 120, 'header survives (160×120)');
  check(decoder.frameCount >= 1, `decodes ${decoder.frameCount} surviving frame(s)`);
  check((await decoder.decodeFrame(0)) !== null, 'first surviving frame decodes');
  console.log(failures === 0 ? 'CRASH-RECOVERY VERIFY GREEN' : `${failures} FAILURES`);
  return failures;
}

void (async () => {
  if (MODE === 'crash') await crash(process.argv[3] ?? '', process.argv[4] ?? '');
  else if (MODE === 'verify') process.exit(await verify(process.argv[3] ?? '', Number(process.argv[4] ?? 0)));
  else console.log('usage: m4_crash crash|verify …');
})();
