// M4 gate (m4-vod-selfhost_20260922): record → serve → decode → scrub → clip.
// A node publisher (real QovEncoder + QovStreamSender) streams 12 synthetic
// frames; the owner (bootstrap claim) records the sid; the recording is
// fetched over the HTTP range endpoint and decoded + scrubbed with the
// QovStreamingDecoder; a keyframe-aligned clip is cut and re-decoded
// standalone. Proves gate criteria 1 and 4 end to end without a browser.
//
// Run against a FRESH server (bootstrap token unspent):
//   cd server/Qord.Sfu && QORD_DB=/tmp/qord-m4.db QORD_RECORDINGS=/tmp/qord-m4-recs dotnet run
//   esbuild tools/gate/m4_record.ts --bundle --platform=node --format=cjs \
//     --outfile=tools/gate/m4_record.cjs --log-level=warning
//   node tools/gate/m4_record.cjs <boot_token> <invite_token>
import { AuthFlow, SfuConnection, Verbs, awaitIdent, clipByteRange, webSocketFactory, writeMediaEnvelope, type AuthStore } from '@qord/protocol';
import { QovEncoder, QovStreamSender, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const BOOT_TOKEN = process.argv[2] ?? '';
const INVITE_TOKEN = process.argv[3] ?? '';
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

const memoryStore: AuthStore = {
  get: () => null,
  set: () => {},
  remove: () => {},
};

/** Builds a real encoded stream: header + N chunks (keyframe every 10). */
function buildSampleStream(frames = FRAMES, width = 160, height = 120, fps = FPS) {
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

function bufferSource(bytes: Uint8Array): StreamDataSource {
  return {
    getSize: () => bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
    isAvailable: (offset, length) => offset + length <= bytes.length,
    getLoadedSize: () => bytes.length,
    isComplete: () => true,
  };
}

const waitUntil = async (cond: () => boolean, ms = 5000): Promise<boolean> => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return cond();
};

async function main(): Promise<number> {
  console.log('M4 gate: record → serve → decode → scrub → clip');
  const base = WS_URL.replace('ws://', 'http://').replace('/ws', '');

  // Two claimed members: the publisher (invite) and the owner (bootstrap).
  const authPublisher = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const publisherIdentity = await authPublisher.claim(INVITE_TOKEN, 'publisher', 'general');
  const authOwner = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const ownerIdentity = await authOwner.claim(BOOT_TOKEN, 'opa', 'general');

  const publisher = new SfuConnection({ url: WS_URL, room: 'general', name: 'publisher', token: publisherIdentity.session });
  const identA = awaitIdent(publisher);
  await publisher.connect();
  check((await identA)?.role === 'member', 'publisher session authenticates');

  const owner = new SfuConnection({ url: WS_URL, room: 'general', name: 'opa', token: ownerIdentity.session });
  const identB = awaitIdent(owner);
  await owner.connect();
  check((await identB)?.role === 'owner', 'bootstrap claim authenticates as owner');

  // Recording lifecycle events land on every member; capture them on the owner.
  let startedRecId = -1;
  let stoppedRecId = -1;
  owner.events.add((ev) => {
    if (ev.kind === 'recording' && ev.state === 'started') startedRecId = ev.rec;
    if (ev.kind === 'recording' && ev.state === 'stopped') stoppedRecId = ev.rec;
  });

  // Publisher announces the rung and header, then streams.
  publisher.send(Verbs.publish(3, 'video', 1));
  const sample = buildSampleStream();
  publisher.send(Verbs.config(3, Buffer.from(sample.header).toString('base64')));

  const sender = new QovStreamSender((packet) => publisher.sendMedia(writeMediaEnvelope(3, 0, packet)), { fecGroupSize: 0 });

  // Admin starts the recording AFTER the header is on record.
  owner.send(Verbs.recordStart(3));
  check(await waitUntil(() => startedRecId > 0), 'RECORD_START acknowledges with a recording id');

  for (const chunk of sample.chunks) {
    sender.sendChunk(chunk, false);
    await new Promise((r) => setTimeout(r, 15));
  }

  owner.send(Verbs.recordStop(3));
  check(await waitUntil(() => stoppedRecId > 0), 'RECORD_STOP acknowledges (auto-recorded bytes finalized)');
  check(startedRecId === stoppedRecId, 'start and stop name the same recording');

  // Serve: member token fetches the recording; no token is forbidden.
  const url = `${base}/recordings/${startedRecId}?token=${publisherIdentity.session}`;
  const response = await fetch(url);
  check(response.status === 200, 'member token fetches the recording');
  const bytes = new Uint8Array(await response.arrayBuffer());
  check(bytes.length > sample.header.length, 'served bytes non-empty');
  const denied = await fetch(`${base}/recordings/${startedRecId}`);
  check(denied.status === 403, 'missing token is forbidden');

  // Decode + scrub the recorded file exactly like the browser will.
  const decoder = new QovStreamingDecoder(bufferSource(bytes));
  await decoder.parseHeader();
  await decoder.buildIndex(false);
  check(decoder.frameCount === FRAMES, `recorded stream decodes with all ${FRAMES} frames`);
  const stats = decoder.getFileStats();
  check(stats !== null && stats.duration > 0, 'duration derives from chunk timestamps');
  check(decoder.getKeyframeIndices()[0] === 0, 'first frame is a keyframe');
  const header = decoder.getHeader();
  check(header !== null && header.width === 160 && header.height === 120, 'recorded header carries source dimensions');
  const first = await decoder.decodeFrame(0);
  check(first !== null && first.pixels.length === 160 * 120 * 4, 'first frame decodes at source dimensions');
  const middle = await decoder.decodeFrame(6);
  check(middle !== null, 'mid-file scrub decodes (keyframe index seek)');
  const back = await decoder.decodeFrame(2);
  check(back !== null, 'backward scrub decodes');

  // Clip: keyframe-aligned cut re-decodes standalone.
  const clipRange = clipByteRange(
    (stats?.chunks ?? []).map((c) => ({ offset: c.offset, size: c.size, timestamp: c.timestamp, type: c.type })),
    0,
    stats?.duration ?? 0,
  );
  check(clipRange !== null, 'clip range resolves');
  if (clipRange) {
    const clipBytes = new Uint8Array(clipRange.headerSize + clipRange.to - clipRange.from);
    clipBytes.set(bytes.subarray(0, clipRange.headerSize), 0);
    clipBytes.set(bytes.subarray(clipRange.from, clipRange.to), clipRange.headerSize);
    const clipDecoder = new QovStreamingDecoder(bufferSource(clipBytes));
    await clipDecoder.parseHeader();
    await clipDecoder.buildIndex(false);
    check(clipDecoder.frameCount >= 1 && clipDecoder.frameCount <= FRAMES, 'clip decodes standalone');
    check((await clipDecoder.decodeFrame(0)) !== null, 'clip first frame decodes');
  }

  await publisher.close();
  await owner.close();

  console.log(failures === 0 ? 'M4 GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then((code) => process.exit(code));
