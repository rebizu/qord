// Mixed-recording decode selfcheck (mixed-recordings_20260925 phase 1,
// recorder proof): builds a mixed .qov file in the recorder's layout —
// [CONFIG header with HONEST audio fields][interleaved video + QOA audio
// chunks][END] — then decodes it standalone with the QovStreamingDecoder and
// asserts both media come back: every frame decodes, the audio track
// extracts, and @qord/editor's classifier names it `mixed`.
//
// This is the decode half of the recorder proof (the C# half lives in
// RecordingManagerTests.MixedInterleavedChunksPassThroughByteForByte); the
// Phase 2 live gate reuses buildMixedStream to decode what the REAL recorder
// wrote.
//
// Run (no server needed): from tools/gate, `pnpm run mixed-decode`.
import { classifyMedia } from '@qord/editor';
import { QovEncoder, QovStreamingDecoder, type StreamDataSource } from '@qord/qov';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

export interface MixedStream {
  header: Uint8Array;
  chunks: Uint8Array[];
}

export interface MixedStreamOptions {
  width?: number;
  height?: number;
  fps?: number;
  frames?: number;
  /** Audio frames per video frame (1 ⇒ audio and video share the cadence). */
  audioPerFrame?: number;
  /** Audio samples per encoded frame (default 1600 = 100 ms at 16 kHz). */
  audioSamples?: number;
}

/** Builds a real encoded mixed stream: video keyframe/P-frames interleaved
 * with QOA audio chunks, one encoder, honest audio header fields. */
export function buildMixedStream(opts: MixedStreamOptions = {}): MixedStream {
  const width = opts.width ?? 160;
  const height = opts.height ?? 120;
  const fps = opts.fps ?? 10;
  const frames = opts.frames ?? 12;
  const audioPerFrame = opts.audioPerFrame ?? 1;
  const audioSamples = opts.audioSamples ?? 1600;
  const flags = 0x04 | 0x10; // HAS_INDEX | INTRA_REFRESH (selftest pattern)
  const enc = new QovEncoder(width, height, fps, 1, flags, 0x10, true, 50,
    undefined, 1, 16_000, false, false); // honest: mono, 16 kHz
  enc.writeHeader();
  const header = enc.headerBytes();
  const chunks: Uint8Array[] = [];
  enc.onChunk = (chunk) => chunks.push(chunk.slice());
  let seed = 987654;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  let audioTick = 0;
  for (let n = 0; n < frames; n++) {
    const ts = Math.round((n * 1e6) / fps);
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i++) pixels[i] = Math.floor(rand() * 256);
    if (n % 10 === 0) enc.encodeKeyframe(pixels, ts);
    else enc.encodePFrame(pixels, ts);
    for (let a = 0; a < audioPerFrame; a++) {
      const pcm = new Float32Array(audioSamples);
      for (let i = 0; i < pcm.length; i++) {
        pcm[i] = 0.2 * Math.sin(2 * Math.PI * 440 * ((audioTick * audioSamples + i) / 16_000));
      }
      enc.encodeAudio(pcm, Math.round((audioTick * audioSamples * 1e6) / 16_000));
      audioTick++;
    }
  }
  return { header, chunks };
}

/** Assembles chunks into the recorder's file layout: [header][chunks][END]. */
export function assembleRecordingFile(stream: MixedStream): Uint8Array {
  const end = new Uint8Array(10); // type 0xFF, flags 0, size 0, timestamp 0
  end[0] = 0xff;
  const total = stream.header.length + stream.chunks.reduce((n, c) => n + c.length, 0) + end.length;
  const file = new Uint8Array(total);
  let off = 0;
  file.set(stream.header, off);
  off += stream.header.length;
  for (const chunk of stream.chunks) {
    file.set(chunk, off);
    off += chunk.length;
  }
  file.set(end, off);
  return file;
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

/** Decodes a mixed recording standalone and asserts both media — the check
 * block shared by this selfcheck and the Phase 2 live gate. Pass
 * `exactFrames` for a synthetic stream or `minFrames` for a live one. */
export async function checkMixedDecodes(
  bytes: Uint8Array,
  frames: { exactFrames?: number; minFrames?: number },
): Promise<void> {
  const decoder = new QovStreamingDecoder(bufferSource(bytes));
  await decoder.parseHeader();
  await decoder.buildIndex(false);
  const stats = decoder.getFileStats();
  check(stats !== null && stats.chunks.length > 0, 'index built over the mixed stream');
  check(classifyMedia((stats?.chunks ?? []).map((c) => c.type)) === 'mixed',
    'classifier names the file mixed');
  if (frames.exactFrames !== undefined) {
    check(decoder.frameCount === frames.exactFrames, `all ${frames.exactFrames} video frames indexed`);
  } else {
    check(decoder.frameCount >= (frames.minFrames ?? 1),
      `video frames indexed (${decoder.frameCount} ≥ ${frames.minFrames ?? 1})`);
  }
  const header = decoder.getHeader();
  check(header !== null && header.audioChannels === 1 && header.audioRate === 16_000,
    'header carries honest audio fields (mono 16 kHz)');
  const first = await decoder.decodeFrame(0);
  check(first !== null, 'first video frame decodes');
  const last = await decoder.decodeFrame(decoder.frameCount - 1);
  check(last !== null, 'last video frame decodes (keyframe seek across audio chunks)');
  const audio = await decoder.getAudioTracks();
  check(audio !== null && audio.samples.length > 0, 'audio track extracts from the mixed file');
  check(audio !== null && audio.rate === 16_000, `audio rate is 16 kHz (got ${audio?.rate})`);
  const totalSamples = audio?.samples.reduce((n, s) => n + s.length, 0) ?? 0;
  check(totalSamples > 0, `audio carries ${totalSamples} samples`);
}

async function main(): Promise<number> {
  console.log('Mixed decode selfcheck (recorder layout, standalone decode):');
  const stream = buildMixedStream({ frames: 12 });
  check(stream.chunks.some((c) => (c[0] ?? 0) < 0x10), 'stream contains video chunks');
  check(stream.chunks.some((c) => (c[0] ?? 0) === 0x10), 'stream contains audio chunks');
  const bytes = assembleRecordingFile(stream);
  await checkMixedDecodes(bytes, { exactFrames: 12 });
  console.log(failures === 0 ? 'MIXED DECODE SELFCHECK GREEN' : `${failures} FAILURES`);
  return failures;
}

// Main-guard: run when THIS file is the esbuild entry (the selfcheck), not
// when the live gate imports the builder helpers (bundled cjs: argv[1] is
// the entry's .cjs path).
if (process.argv[1]?.endsWith('mixed_decode.cjs')) {
  void main().then((code) => process.exit(code));
}
