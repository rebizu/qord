// M2 gate: video round-trip entirely through the real machinery —
// QovEncoder (keyframe + P-frames on a synthetic moving pattern) →
// QovStreamSender packetization → QovStreamReceiver reassembly →
// QovStreamingDecoder live decode. Same chunk/fragment/index path the
// browser sender/receiver use; only getUserMedia/canvas are simulated.
import { QovEncoder, QovStreamReceiver, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

const W = 160;
const H = 120;
let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function makePattern(frameIndex: number): Uint8ClampedArray {
  // Moving vertical stripe on a gray field — enough structure for lossy DCT.
  const px = new Uint8ClampedArray(W * H * 4);
  const stripe = (frameIndex * 7) % W;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      px[i] = x === stripe ? 240 : 40 + ((x * 3) % 64);
      px[i + 1] = y === stripe ? 240 : 40 + ((y * 3) % 64);
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  }
  return px;
}

function meanAbsError(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

async function main(): Promise<void> {
  console.log('M2 gate: video round-trip (encode → packetize → reassemble → decode)');

  const encoded: Uint8Array[] = [];
  const enc = new QovEncoder(W, H, 30, 1, 0x04, 0x10, true, 60, undefined, 0, 0, false, false);
  enc.writeHeader();
  const header = enc.headerBytes();
  enc.onChunk = (chunk) => encoded.push(chunk);

  // Keyframe first, then P-frames (matches the SimulcastRouter cadence).
  enc.encodeKeyframe(makePattern(0), 0);
  for (let f = 1; f < 10; f++) enc.encodePFrame(makePattern(f), f * 33000);

  check(header.length >= 24 && header[0] === 0x71, 'QOV header emitted (qovf magic)');
  // writeHeader() also emits a type-0x0 metadata chunk, so 1 metadata + 10 frames.
  check(encoded.length === 11, `11 chunks emitted (1 metadata + 10 frames, got ${encoded.length})`);

  // Packetize exactly like the browser sender: QovStreamSender → raw packets.
  const packets: Uint8Array[] = [];
  const stream = new (await import('@qord/qov')).QovStreamSender((p) => packets.push(p));
  for (const chunk of encoded) stream.sendChunk(chunk, false);
  check(packets.length > 10, `packetized into ${packets.length} QOVP packets`);

  // Receive + live decode (the browser receiver's buffer/decoder pattern):
  // the QOV file header arrives first (via CONFIG on the control channel),
  // then TRANSPORT PACKETS go through QovStreamReceiver, whose onChunk
  // yields reassembled QOV chunks for the live decoder.
  const buffer = new Uint8Array(8 << 20);
  let writePos = 0;
  buffer.set(header, 0);
  writePos = header.length;

  let decoded = 0;
  let worstError = 0;
  let decoding = Promise.resolve();

  const source: StreamDataSource = {
    read: async (offset, length) => buffer.subarray(offset, offset + length),
    isAvailable: (offset, length) => offset + length <= writePos,
    getSize: () => null,
    getLoadedSize: () => writePos,
  };
  const decoder = new QovStreamingDecoder(source);
  await decoder.parseHeader();

  const receiver = new QovStreamReceiver(
    (chunk, isAudio) => {
      void isAudio;
      if (writePos + chunk.length > buffer.length) return;
      buffer.set(chunk, writePos);
      writePos += chunk.length;
      decoding = decoding.then(async () => {
        await decoder.extendIndex();
        while (decoded < decoder.frameCount) {
          const frame = await decoder.decodeFrame(decoded);
          if (!frame) break;
          decoded++;
          const err = meanAbsError(frame.pixels, makePattern(decoded - 1));
          if (err > worstError) worstError = err;
        }
      });
    },
    () => {},
    { frameIntervalMs: 33 },
  );
  receiver.start();
  for (const p of packets) receiver.handlePacket(p);
  await decoding;
  await new Promise((r) => setTimeout(r, 50));
  await decoding;

  // The live index counts frame chunks only (metadata chunk 0x0 is skipped),
  // so 10 encoded frames → frameCount 10 even though 11 chunks flowed through.
  check(decoder.frameCount === 10, `frame index covers all 10 frames (got ${decoder.frameCount})`);
  check(decoded === decoder.frameCount, `every indexed frame decoded (${decoded}/${decoder.frameCount})`);
  check(worstError < 30, `decoded pixels track the source (worst MAE ${worstError.toFixed(1)} < 30)`);

  // Regression: headerBytes() must return only the 24/32-byte header even
  // after frames have grown the buffer (the per-keyframe CONFIG sender
  // relies on this; the old sliceFrom(0) copy blew the stack in browsers).
  const lateHeader = enc.headerBytes();
  check(
    (lateHeader.length === 24 || lateHeader.length === 32) && lateHeader[0] === 0x71,
    `headerBytes() returns only the header after encoding (got ${lateHeader.length} B)`,
  );

  console.log(failures === 0 ? 'VIDEO ROUND-TRIP GREEN' : `${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
}

declare const process: { exit(code?: number): never };
void main();
