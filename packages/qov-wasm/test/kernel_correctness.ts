// Phase 0 kernel correctness test (wasm-encoder_20261008).
//
// Asserts the WASM kernels match the TS hot-loop port byte-for-byte on
// deterministic fixtures — the spike's correctness anchor turned into a
// real failing test. The full decode-level parity harness lands in Phase 1
// (RED) / Phase 2 (GREEN); this guards the crate skeleton until then.
//
// Run: pnpm --filter @qord/qov-wasm test

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { forwardDCT, DEFAULT_QUANT_LUMA, DEFAULT_QUANT_CHROMA, deriveLossyParams } from '@qord/qov';

const req = createRequire(__filename);

// The generated wasm-pack glue (pkg/, gitignored) — typed locally so the
// test never depends on generated .d.ts artifacts. The bundle lands in
// test/, so the glue path is computed from the bundle's real location.
interface PlaneEncoderLike {
  encode(plane: Uint8Array, w: number, h: number, quant: Uint8Array, scale: number): void;
  out_copy(dst: Uint8Array): number;
}
interface WasmGlue {
  PlaneEncoder: new (simd: boolean) => PlaneEncoderLike;
  build_info(): string;
}
const wasmMod = req(join(dirname(__filename), '..', 'pkg', 'qov_wasm.js')) as WasmGlue;

const SCALE = 1.0 / (0.1 + deriveLossyParams(60).dctQp * 0.1);

const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];

function makePlane(w: number, h: number, seed: number): Uint8Array {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const p = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v =
        128 + 50 * Math.sin(x / 37 + seed) + 35 * Math.cos(y / 23) + (rnd() - 0.5) * 28;
      p[y * w + x] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return p;
}

/** TS hot-loop port of writeDctBlock (eg=false) — same as the bench kernel. */
function tsPlaneRle(plane: Uint8Array, w: number, h: number, quant: number[]): Uint8Array {
  const block = new Float32Array(64);
  const coeffs = new Float32Array(64);
  const out: number[] = [];
  const blocksX = Math.ceil(w / 8);
  const blocksY = Math.ceil(h / 8);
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
      const dcVal = Math.round((coeffs[0] * SCALE) / quant[0]);
      out.push((dcVal >> 8) & 0xff, dcVal & 0xff);
      let zeroRun = 0;
      for (let k = 1; k < 64; k++) {
        const z = ZIGZAG[k];
        const prod = (coeffs[z] * SCALE) / quant[z];
        const qVal = prod > -1.0 && prod < 1.0 ? 0 : Math.round(prod);
        if (qVal === 0) {
          zeroRun++;
          continue;
        }
        while (zeroRun >= 16) {
          out.push(0xf0);
          zeroRun -= 16;
        }
        let size = 0;
        if (qVal >= -128 && qVal <= 127) size = 1;
        else if (qVal >= -32768 && qVal <= 32767) size = 2;
        else if (qVal >= -8388608 && qVal <= 8388607) size = 3;
        else size = 4;
        out.push((zeroRun << 4) | size);
        for (let sh = size - 1; sh >= 0; sh--) out.push((qVal >> (8 * sh)) & 0xff);
        zeroRun = 0;
      }
      out.push(0x00);
    }
  }
  return Uint8Array.from(out);
}

const readback = new Uint8Array(4 * 1024 * 1024);

function wasmPlaneRle(
  enc: { encode: (p: Uint8Array, w: number, h: number, q: Uint8Array, s: number) => void; out_copy: (d: Uint8Array) => number },
  plane: Uint8Array,
  w: number,
  h: number,
  quant: Uint8Array,
): Uint8Array {
  enc.encode(plane, w, h, quant, SCALE);
  return readback.slice(0, enc.out_copy(readback));
}

interface Fixture {
  label: string;
  w: number;
  h: number;
  seed: number;
  quant: Uint8Array;
}

const fixtures: Fixture[] = [
  { label: 'luma 320x240', w: 320, h: 240, seed: 7, quant: Uint8Array.from(DEFAULT_QUANT_LUMA) },
  { label: 'chroma 160x120', w: 160, h: 120, seed: 99, quant: Uint8Array.from(DEFAULT_QUANT_CHROMA) },
  { label: 'noise 64x64', w: 64, h: 64, seed: 12345, quant: Uint8Array.from(DEFAULT_QUANT_LUMA) },
  { label: 'edge 8x8 (single block)', w: 8, h: 8, seed: 3, quant: Uint8Array.from(DEFAULT_QUANT_LUMA) },
  { label: 'partial 13x9 (OOB blocks)', w: 13, h: 9, seed: 555, quant: Uint8Array.from(DEFAULT_QUANT_CHROMA) },
];

let failures = 0;
const encScalar = new wasmMod.PlaneEncoder(false);
const encSimd = new wasmMod.PlaneEncoder(true);
for (const f of fixtures) {
  const plane = makePlane(f.w, f.h, f.seed);
  const want = tsPlaneRle(plane, f.w, f.h, Array.from(f.quant));
  for (const [flavor, enc] of [
    ['scalar', encScalar],
    ['simd', encSimd],
  ] as const) {
    const got = wasmPlaneRle(enc, plane, f.w, f.h, f.quant);
    const same = got.length === want.length && got.every((b, i) => b === want[i]);
    if (!same) {
      failures++;
      let diffs = 0;
      for (let i = 0; i < Math.min(got.length, want.length); i++) if (got[i] !== want[i]) diffs++;
      diffs += Math.abs(got.length - want.length);
      console.error(`FAIL ${f.label} [${flavor}]: ${diffs} byte diffs (len got=${got.length} want=${want.length})`);
    } else {
      console.log(`ok   ${f.label} [${flavor}] (${want.length} bytes, byte-identical)`);
    }
  }
}

if (failures > 0) {
  console.error(`\n${failures} kernel divergence(s)`);
  process.exit(1);
}
console.log('\nall kernels byte-identical to the TS hot-loop port');
