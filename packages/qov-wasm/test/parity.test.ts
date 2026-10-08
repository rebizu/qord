// Parity harness (wasm-encoder_20261008 Phase 1 RED / Phase 2 GREEN).
//
// For deterministic fixture pixel matrices, encodes the same moving stream
// through BOTH encoders — the TS reference (QovEncoder, @qord/qov,
// verbatim upstream) and the WASM-path encoder (QovWasmEncoder,
// @qord/qov-wasm) — then decodes both chunk streams through the real
// QovStreamingDecoder and asserts:
//
//   1. CONFIG header equality — headerBytes() byte-identical for identical
//      constructor args (the honest-CONFIG rule: same declaration, same
//      header).
//   2. Chunk-stream shape equality — same chunk count, same per-chunk type
//      and flags bytes (framing). Chunk SIZES may differ slightly (near-tie
//      quantization flips change LZ4 input by a few bytes) and are only
//      reported.
//   3. Pixel parity — for every frame index, the WASM-decoded pixels sit
//      within the lossy epsilon of the TS-decoded pixels (decode-equivalent,
//      NOT byte-identical).
//
// The epsilon: the M2 round-trip gate allows MAE < 30 between source and
// decoded (tools/gate/m2_roundtrip.ts) for the same quality-60 pipeline —
// that is the pipeline's own loss budget. A same-design re-encode must sit
// far inside it: EPSILON = 30 per-channel absolute on maxAbsDelta, plus a
// ≤1% divergent-bytes bound per frame. Observed reality (drift probe):
// frames 0-6 byte-identical, then a single SIMD-vs-f64 coefficient tie-flip
// puts ~0.15% of bytes at delta ≤19 for the rest of the stream (constant —
// the divergence enters the reference planes and does not grow). Keyframes
// are byte-identical, so frame 0 must show delta 0 exactly.
//
// RED was: QovWasmEncoder as a Phase-1 stub — every check failed until
// Phase 2 implemented it. Run: pnpm --filter @qord/qov-wasm test

import {
  QovEncoder,
  QovStreamingDecoder,
  type QovFrame,
  type StreamDataSource,
} from '@qord/qov';
import { QovWasmEncoder, initQovWasm, wasmAvailable } from '../src/index';

const EPSILON = 30;
const MAX_DIVERGENT_FRACTION = 0.01;

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Moving vertical stripe on a structured field (m2_roundtrip precedent —
 * deterministic, enough structure for lossy DCT, real motion for P-frames). */
function makePattern(frameIndex: number, w: number, h: number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  const stripe = (frameIndex * 7) % w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      px[i] = x === stripe ? 240 : 40 + ((x * 3) % 64);
      px[i + 1] = y === stripe ? 240 : 40 + ((y * 3) % 64);
      px[i + 2] = 128;
      px[i + 3] = 255;
    }
  }
  return px;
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

interface EncodedStream {
  header: Uint8Array;
  chunks: Uint8Array[];
}

function encodeWith(make: () => EncodedStream): EncodedStream {
  return make();
}

function tsStream(w: number, h: number, frames: number): EncodedStream {
  const chunks: Uint8Array[] = [];
  const enc = new QovEncoder(w, h, 15, 1, 0x04, 0x10, true, 60, undefined, 0, 0, false, false);
  enc.writeHeader();
  const header = enc.headerBytes().slice();
  enc.onChunk = (chunk) => chunks.push(chunk.slice());
  enc.encodeKeyframe(makePattern(0, w, h), 0);
  for (let f = 1; f < frames; f++) enc.encodePFrame(makePattern(f, w, h), f * 66000);
  return { header, chunks };
}

function wasmStream(w: number, h: number, frames: number): EncodedStream {
  const chunks: Uint8Array[] = [];
  const enc = new QovWasmEncoder(w, h, 15, 1, 0x04, 0x10, true, 60, undefined, 0, 0, false, false);
  enc.writeHeader();
  const header = enc.headerBytes().slice();
  enc.onChunk = (chunk) => chunks.push(chunk.slice());
  enc.encodeKeyframe(makePattern(0, w, h), 0);
  for (let f = 1; f < frames; f++) enc.encodePFrame(makePattern(f, w, h), f * 66000);
  return { header, chunks };
}

function concat(header: Uint8Array, chunks: Uint8Array[]): Uint8Array {
  const total = header.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  out.set(header, 0);
  let pos = header.length;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

async function decodeAll(bytes: Uint8Array, frameCount: number): Promise<(QovFrame | null)[]> {
  const decoder = new QovStreamingDecoder(bufferSource(bytes));
  await decoder.parseHeader();
  await decoder.buildIndex(false);
  const frames: (QovFrame | null)[] = [];
  for (let i = 0; i < frameCount; i++) frames.push(await decoder.decodeFrame(i));
  return frames;
}

async function main(): Promise<void> {
  console.log('qov-wasm parity harness (TS reference vs WASM path, decode-level)');
  check(await initQovWasm(), 'WASM module loads and validates SIMD128');
  check(wasmAvailable(), 'encoder reports WASM availability');

  for (const [w, h, frames] of [
    [320, 240, 12],
    [160, 120, 12],
  ] as const) {
    console.log(`\nfixture ${w}x${h}, ${frames} frames (KF + P-frames, moving stripe):`);
    let ts: EncodedStream;
    let was: EncodedStream;
    try {
      ts = encodeWith(() => tsStream(w, h, frames));
    } catch (e) {
      check(false, `TS reference encode failed unexpectedly: ${(e as Error).message}`);
      continue;
    }
    try {
      was = encodeWith(() => wasmStream(w, h, frames));
    } catch (e) {
      check(false, `WASM encode available (${(e as Error).message})`);
      continue;
    }

    check(bytesEqual(ts.header, was.header), 'CONFIG header byte-identical');

    check(
      was.chunks.length === ts.chunks.length,
      `chunk count equal (${was.chunks.length} vs ${ts.chunks.length})`,
    );
    const n = Math.min(ts.chunks.length, was.chunks.length);
    let shapeOk = true;
    for (let i = 0; i < n; i++) {
      if (ts.chunks[i][0] !== was.chunks[i][0] || ts.chunks[i][1] !== was.chunks[i][1]) {
        shapeOk = false;
        break;
      }
    }
    check(shapeOk, 'per-chunk type+flags sequence equal (framing shape)');
    const sizeDelta = ts.chunks.reduce((acc, c, i) => Math.max(acc, Math.abs(c.length - (was.chunks[i]?.length ?? 0))), 0);
    console.log(`      (chunk size worst delta: ${sizeDelta} B — reported, not asserted)`);

    const tsFrames = await decodeAll(concat(ts.header, ts.chunks), frames);
    const wasFrames = await decodeAll(concat(was.header, was.chunks), frames);
    check(tsFrames.every((f) => f !== null), 'TS stream fully decodes');
    check(wasFrames.every((f) => f !== null), 'WASM stream fully decodes');

    let worst = 0;
    let worstFrame = -1;
    let worstFraction = 0;
    let worstFractionFrame = -1;
    for (let i = 0; i < frames; i++) {
      const a = tsFrames[i]?.pixels;
      const b = wasFrames[i]?.pixels;
      if (!a || !b) continue;
      let max = 0;
      let diff = 0;
      for (let j = 0; j < a.length; j++) {
        const d = a[j] > b[j] ? a[j] - b[j] : b[j] - a[j];
        if (d > max) max = d;
        if (d !== 0) diff++;
      }
      const fraction = diff / a.length;
      if (max > worst) {
        worst = max;
        worstFrame = i;
      }
      if (fraction > worstFraction) {
        worstFraction = fraction;
        worstFractionFrame = i;
      }
      if (i === 0) check(max === 0, 'keyframe decodes byte-identical (frame 0)');
    }
    check(
      worst <= EPSILON,
      `pixel parity within epsilon (worst maxAbsDelta ${worst} at frame ${worstFrame} ≤ ${EPSILON})`,
    );
    check(
      worstFraction <= MAX_DIVERGENT_FRACTION,
      `divergence bounded (worst ${(worstFraction * 100).toFixed(3)}% of bytes at frame ${worstFractionFrame} ≤ ${MAX_DIVERGENT_FRACTION * 100}%)`,
    );
  }

  console.log(
    failures === 0 ? '\nPARITY GREEN' : `\n${failures} FAILURE(S) — parity harness red`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

declare const process: { exit(code?: number): never };
void main();
