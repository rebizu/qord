// Spike microbench (Phase 0, wasm-encoder_20261008).
//
// Measures, in node on this machine:
//   1. Correctness anchors — the Rust scalar kernel must produce the same
//      RLE byte stream as the TS hot-loop port (f64 mirror); the SIMD
//      kernel's divergences are counted and reported.
//   2. Kernel timings — per-frame ms for the DCT + quantize + RLE +
//      reconstruct loop over a YUV420 frame (Y + U + V), TS vs WASM scalar
//      vs WASM SIMD, at 320×240 and 640×480.
//   3. Real QovEncoder full-frame encode (the video-sender configuration:
//      YUV420, quality 60, compression on, no motion/structured flags),
//      keyframe and P-frame split.
//
// Run: pnpm --filter @qord/qov-wasm bench  (esbuild → cjs → node)

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';

// cjs bundle: node's module wrapper provides __filename.
declare const __filename: string;

import {
  forwardDCT,
  inverseDCTRaw,
  DEFAULT_QUANT_LUMA,
  DEFAULT_QUANT_CHROMA,
  deriveLossyParams,
  QovEncoder,
} from '@qord/qov';

const req = createRequire(__filename);

// The generated wasm-pack glue (pkg/, gitignored) — typed locally so the
// bench never depends on generated .d.ts artifacts.
interface PlaneEncoderLike {
  encode(plane: Uint8Array, w: number, h: number, quant: Uint8Array, scale: number): void;
  out_copy(dst: Uint8Array): number;
}
interface WasmGlue {
  PlaneEncoder: new (simd: boolean) => PlaneEncoderLike;
  build_info(): string;
}
const wasmMod = req(join(dirname(__filename), 'pkg', 'qov_wasm.js')) as WasmGlue;

const QUALITY = 60; // video-sender quality
const lossy = deriveLossyParams(QUALITY);
const SCALE = 1.0 / (0.1 + lossy.dctQp * 0.1);

// ---------------------------------------------------------------------------
// Deterministic video-like fixtures: smooth structure + bounded noise.
// ---------------------------------------------------------------------------
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makePlane(w: number, h: number, seed: number): Uint8Array {
  const rnd = lcg(seed);
  const p = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v =
        128 +
        50 * Math.sin(x / 37 + seed) +
        35 * Math.cos(y / 23) +
        18 * Math.sin((x + y) / 11) +
        (rnd() - 0.5) * 28;
      p[y * w + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return p;
}

function makeRgba(w: number, h: number, seed: number): Uint8ClampedArray {
  const rnd = lcg(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      data[o] = Math.max(0, Math.min(255, 128 + 60 * Math.sin(x / 41 + seed) + (rnd() - 0.5) * 40));
      data[o + 1] = Math.max(0, Math.min(255, 128 + 60 * Math.cos(y / 29) + (rnd() - 0.5) * 40));
      data[o + 2] = Math.max(0, Math.min(255, 128 + 40 * Math.sin((x + y) / 17) + (rnd() - 0.5) * 40));
      data[o + 3] = 255;
    }
  }
  return data;
}

// ---------------------------------------------------------------------------
// TS kernel — the exact hot-loop math of QovEncoder.writeDctBlock (eg=false)
// + dct.ts forwardDCT/inverseDCTRaw, isolated from the writer plumbing.
// ---------------------------------------------------------------------------
class TsKernel {
  private block = new Float32Array(64);
  private coeffs = new Float32Array(64);
  private recCoeffs = new Float32Array(64);
  private rec = new Float32Array(64);
  out = new Uint8Array(0);
  outLen = 0;

  encodePlane(plane: Uint8Array, w: number, h: number, quant: number[] | Uint8Array): void {
    if (this.out.length < (w * h) / 2 + 4096) {
      this.out = new Uint8Array(Math.ceil((w * h) / 2) + 4096);
    }
    this.outLen = 0;
    const blocksX = Math.ceil(w / 8);
    const blocksY = Math.ceil(h / 8);
    const { block, coeffs, recCoeffs, rec, out } = this;

    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        const x0 = bx * 8;
        const y0 = by * 8;
        for (let yy = 0; yy < 8; yy++) {
          for (let xx = 0; xx < 8; xx++) {
            const px = x0 + xx;
            const py = y0 + yy;
            block[yy * 8 + xx] = px < w && py < h ? plane[py * w + px] : 0;
          }
        }

        forwardDCT(block, coeffs);

        // quantize + RLE (writeDctBlock, eg = false)
        const dcVal = Math.round(coeffs[0] * SCALE / quant[0]);
        out[this.outLen++] = (dcVal >> 8) & 0xff;
        out[this.outLen++] = dcVal & 0xff;
        let zeroRun = 0;
        for (let k = 1; k < 64; k++) {
          const z = ZIGZAG[k];
          const prod = coeffs[z] * SCALE / quant[z];
          const qVal = prod > -1.0 && prod < 1.0 ? 0 : Math.round(prod);
          if (qVal === 0) {
            zeroRun++;
            continue;
          }
          while (zeroRun >= 16) {
            out[this.outLen++] = 0xf0;
            zeroRun -= 16;
          }
          let size = 0;
          if (qVal >= -128 && qVal <= 127) size = 1;
          else if (qVal >= -32768 && qVal <= 32767) size = 2;
          else if (qVal >= -8388608 && qVal <= 8388607) size = 3;
          else size = 4;
          out[this.outLen++] = (zeroRun << 4) | size;
          for (let sh = size - 1; sh >= 0; sh--) {
            out[this.outLen++] = (qVal >> (8 * sh)) & 0xff;
          }
          zeroRun = 0;
        }
        out[this.outLen++] = 0x00; // EOB

        // reconstruction (recCoeffs + inverseDCTRaw — real per-block cost)
        recCoeffs[0] = dcVal * quant[0] / SCALE;
        for (let k = 1; k < 64; k++) {
          const z = ZIGZAG[k];
          const prod = coeffs[z] * SCALE / quant[z];
          const qVal = prod > -1.0 && prod < 1.0 ? 0 : Math.round(prod);
          recCoeffs[z] = qVal * quant[z] / SCALE;
        }
        inverseDCTRaw(recCoeffs, rec);
      }
    }
  }
}

const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];

// ---------------------------------------------------------------------------
// WASM kernels
// ---------------------------------------------------------------------------
const encSimd = new wasmMod.PlaneEncoder(true);
const encScalar = new wasmMod.PlaneEncoder(false);

// Scratch readback buffer — allocation-free steady state; copies happen
// outside timed regions (encode-only is measured).
const readback = new Uint8Array(4 * 1024 * 1024);

function wasmEncode(
  enc: { encode: (p: Uint8Array, w: number, h: number, q: Uint8Array, s: number) => void; out_copy: (d: Uint8Array) => number },
  plane: Uint8Array,
  w: number,
  h: number,
  quant: Uint8Array,
): { bytes: Uint8Array; len: number } {
  enc.encode(plane, w, h, quant, SCALE);
  const len = enc.out_copy(readback);
  return { bytes: readback.slice(0, len), len };
}

// Scratch wasm buffers — allocation-free steady state for timing.
function wasmEncodeTimed(
  enc: { encode: (p: Uint8Array, w: number, h: number, q: Uint8Array, s: number) => void },
  planes: { plane: Uint8Array; w: number; h: number; quant: Uint8Array }[],
): void {
  for (const { plane, w, h, quant } of planes) {
    enc.encode(plane, w, h, quant, SCALE);
  }
}

// ---------------------------------------------------------------------------
// Timing harness
// ---------------------------------------------------------------------------
function timeCell(fn: () => void, minMs = 1500): { msPer: number; iters: number } {
  fn();
  fn();
  let iters = 1;
  for (;;) {
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) fn();
    const dt = performance.now() - t0;
    if (dt >= minMs) return { msPer: dt / iters, iters };
    iters = Math.min(4000, Math.max(iters + 1, Math.ceil((iters * minMs * 1.2) / dt)));
    if (globalThis.gc) globalThis.gc();
  }
}

function fmt(n: number): string {
  return n >= 100 ? n.toFixed(1) : n >= 10 ? n.toFixed(2) : n.toFixed(3);
}

interface FrameSet {
  w: number;
  h: number;
  planes: { plane: Uint8Array; w: number; h: number; quant: Uint8Array }[];
  y: Uint8Array;
  u: Uint8Array;
  v: Uint8Array;
  uw: number;
  uh: number;
}

function makeFrameSet(w: number, h: number, seed: number): FrameSet {
  const uw = Math.ceil(w / 2);
  const uh = Math.ceil(h / 2);
  const y = makePlane(w, h, seed);
  const u = makePlane(uw, uh, seed + 101);
  const v = makePlane(uw, uh, seed + 202);
  return {
    w,
    h,
    planes: [
      { plane: y, w, h, quant: Uint8Array.from(DEFAULT_QUANT_LUMA) },
      { plane: u, w: uw, h: uh, quant: Uint8Array.from(DEFAULT_QUANT_CHROMA) },
      { plane: v, w: uw, h: uh, quant: Uint8Array.from(DEFAULT_QUANT_CHROMA) },
    ],
    y,
    u,
    v,
    uw,
    uh,
  };
}

function frameKernelMs(
  encode: (planes: { plane: Uint8Array; w: number; h: number; quant: Uint8Array }[]) => void,
  fs: FrameSet,
): number {
  return timeCell(() => encode(fs.planes)).msPer;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  console.log(`# qov-wasm spike bench — ${wasmMod.build_info()}`);
  console.log(`# quality ${QUALITY}: dctQp=${lossy.dctQp} yQuant=${lossy.yQuant} uvQuant=${lossy.uvQuant} scale=${SCALE.toFixed(4)}`);
  const nodeVer = process.version;
  console.log(`# node ${nodeVer}, ${process.arch}`);

  // ---- 1. correctness anchors -------------------------------------------
  console.log('\n## Correctness anchors (kernel byte streams vs TS port)\n');
  const ts = new TsKernel();
  const fixes = [
    { label: 'smooth+noise 320x240 Y', w: 320, h: 240, seed: 7 },
    { label: 'smooth+noise 160x120 U', w: 160, h: 120, seed: 99 },
    { label: 'noise-heavy 64x64', w: 64, h: 64, seed: 12345 },
  ];
  for (const f of fixes) {
    const plane = makePlane(f.w, f.h, f.seed);
    const quant = Uint8Array.from(DEFAULT_QUANT_LUMA);
    ts.encodePlane(plane, f.w, f.h, Array.from(quant));
    const tsBytes = ts.out.slice(0, ts.outLen);

    const scalar = wasmEncode(encScalar, plane, f.w, f.h, quant);
    const simd = wasmEncode(encSimd, plane, f.w, f.h, quant);

    const diffAt = (a: Uint8Array, b: Uint8Array): number => {
      let d = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) d++;
      return d + Math.abs(a.length - b.length);
    };
    console.log(
      `${f.label}: len ts=${tsBytes.length} scalar=${scalar.len} simd=${simd.len} | ` +
        `byte-diffs ts↔scalar=${diffAt(tsBytes, scalar.bytes.subarray(0, scalar.len))} ` +
        `ts↔simd=${diffAt(tsBytes, simd.bytes.subarray(0, simd.len))}`,
    );
  }

  // ---- 2. kernel timings -------------------------------------------------
  console.log('\n## Kernel timings (DCT + quantize + RLE + reconstruct, Y+U+V per frame)\n');
  const results: Record<string, Record<string, number>> = {};
  for (const [w, h] of [
    [320, 240],
    [640, 480],
  ] as const) {
    const fs = makeFrameSet(w, h, 7);
    const mpx = (1.5 * w * h) / 1e6;
    const tsMs = frameKernelMs((ps) => {
      for (const p of ps) ts.encodePlane(p.plane, p.w, p.h, p.quant);
    }, fs);
    const scalarMs = frameKernelMs((ps) => wasmEncodeTimed(encScalar, ps), fs);
    const simdMs = frameKernelMs((ps) => wasmEncodeTimed(encSimd, ps), fs);
    results[`${w}x${h}`] = { ts: tsMs, 'wasm-scalar': scalarMs, 'wasm-simd': simdMs };
    console.log(
      `${w}x${h} (${mpx.toFixed(2)} Mpx/frame):`,
      `ts=${fmt(tsMs)}ms (${fmt(mpx / (tsMs / 1000))} Mpx/s)`,
      `wasm-scalar=${fmt(scalarMs)}ms (${fmt(scalarMs / tsMs)}x)`,
      `wasm-simd=${fmt(simdMs)}ms (${fmt(tsMs / simdMs)}x vs ts, ${fmt(scalarMs / simdMs)}x vs scalar)`,
    );
  }

  // ---- 3. real QovEncoder full-frame -------------------------------------
  console.log('\n## Real QovEncoder full-frame (video-sender config: YUV420, q60, compressed)\n');
  console.log('# moving fixtures (15-frame cycle) — P-frames carry real deltas, no temporal free-ride');
  const real: Record<string, { kfMs: number; pfMs: number }> = {};
  for (const [w, h] of [
    [320, 240],
    [640, 480],
  ] as const) {
    const CYCLE = 15;
    const frames: Uint8ClampedArray[] = [];
    for (let i = 0; i < CYCLE; i++) frames.push(makeRgba(w, h, 42 + i));
    const log = console.log;
    console.log = () => {};
    let enc: QovEncoder;
    try {
      enc = new QovEncoder(w, h, 15, 1, 0x04, 0x10, true, QUALITY, undefined, 0, 0, false, false);
    } finally {
      console.log = log;
    }
    // warmup
    for (let i = 0; i < 4; i++) {
      if (i % 10 === 0) enc.encodeKeyframe(frames[i % CYCLE], i * 66000);
      else enc.encodePFrame(frames[i % CYCLE], i * 66000);
    }
    const N = 60;
    let kfN = 0;
    let pfN = 0;
    let kfMs = 0;
    let pfMs = 0;
    if (globalThis.gc) globalThis.gc();
    for (let i = 0; i < N; i++) {
      const f = frames[i % CYCLE];
      const t0 = performance.now();
      if (i % 10 === 0) {
        enc.encodeKeyframe(f, i * 66000);
        kfN++;
      } else {
        enc.encodePFrame(f, i * 66000);
        pfN++;
      }
      const dt = performance.now() - t0;
      if (i % 10 === 0) kfMs += dt;
      else pfMs += dt;
    }
    real[`${w}x${h}`] = { kfMs: kfMs / kfN, pfMs: pfMs / pfN };
    console.log(
      `${w}x${h}: keyframe=${fmt(kfMs / kfN)}ms (n=${kfN}) pframe=${fmt(pfMs / pfN)}ms (n=${pfN})`,
    );
  }

  // ---- verdict math -------------------------------------------------------
  // The SIMD kernel time is the per-frame FLOOR (every block coded, plumbing
  // excluded); the moving-fixture TS full-frame is the pessimistic CEILING
  // (the hot loops go to ~0 but every skip, pred, motion and LZ4 cost
  // remains TS). The projected WASM full-frame lands inside [floor, ceiling].
  console.log('\n## Budget projection (floor = SIMD kernel worst-case, ceiling = TS full-frame)\n');
  const r240 = results['320x240'];
  const r480 = results['640x480'];
  const bounds = (label: string, res: { kfMs: number; pfMs: number }, kern: Record<string, number>): { floor: number; ceil: number } => {
    const floor = kern['wasm-simd'];
    const ceil = res.pfMs;
    console.log(
      `${label}: TS real P=${fmt(res.pfMs)}ms KF=${fmt(res.kfMs)}ms | kernel ts=${fmt(kern.ts)}ms simd=${fmt(kern['wasm-simd'])}ms | projected WASM P in [${fmt(floor)}, ${fmt(ceil)}]ms`,
    );
    return { floor, ceil };
  };
  const b240 = bounds('320x240', real['320x240'], r240);
  const b480 = bounds('640x480', real['640x480'], r480);
  // Additive model — valid here because kernel_ts < real P at BOTH sizes
  // (the TS hot loop is a strict subset of the frame cost), so swapping it
  // for the SIMD kernel: proj = real_P − kernel_ts + kernel_simd.
  const proj240 = real['320x240'].pfMs - r240.ts + r240['wasm-simd'];
  const proj480 = real['640x480'].pfMs - r480.ts + r480['wasm-simd'];
  console.log(
    `additive projection (hot-loop subset model): 240p P≈${fmt(proj240)}ms, 480p P≈${fmt(proj480)}ms`,
  );
  const worstSum = b480.ceil + b240.ceil + b240.ceil * 0.25; // 160×120 = ¼ of 320×240 (linear)
  const floorSum = b480.floor + b240.floor + b240.floor * 0.25;
  const projSum = proj480 + proj240 + proj240 * 0.25;
  console.log(
    `three-rung sum @15fps: floor=${fmt(floorSum)}ms additive≈${fmt(projSum)}ms ceiling=${fmt(worstSum)}ms vs 66.7ms budget`,
  );
  console.log(
    `240p30: P in [${fmt(b240.floor)}, ${fmt(b240.ceil)}]ms vs 33.3ms budget | 480p15: P in [${fmt(b480.floor)}, ${fmt(b480.ceil)}]ms vs 66.7ms budget`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
