//! SIMD128 WASM port of the QOV encoder hot loops.
//!
//! TS reference (packages/qov, verbatim upstream): `dct.ts` `forwardDCT` /
//! `inverseDCTRaw` and the quantize + run-length loop in
//! `QovEncoder.writeDctBlock` (legacy non-exp-golomb path).
//!
//! Two flavors per transform:
//! - **scalar** mirrors the TS math operation-for-operation in f64 — same
//!   accumulation order, same `Math.round` semantics — and is the
//!   skeleton's correctness anchor (byte-level RLE comparison vs TS).
//! - **simd** computes the same transforms with `f32x4` v128 lanes and f32
//!   accumulation (decode-equivalent within the lossy epsilon; the Phase 2
//!   parity harness is the gate, not byte equality). A v128 carries FOUR
//!   f32 lanes, so every 8-wide row is a lo/hi pair of v128s.
//!
//! Coefficient convention (both flavors): separable row/column passes with
//! M[a][b] = cos((2a+1)·b·π/16) — the same values as the TS COS_TABLE.
//! `out[v][u] = ¼·Cv·Cu·Σy Σx B[y][x]·M[x][u]·M[y][v]` (forward) and the
//! transposed identity (inverse, no level shift, no clamp).

use std::arch::wasm32::*;
use std::sync::OnceLock;
use wasm_bindgen::prelude::*;

/// Standard zigzag order (dct.ts ZIGZAG — keep identical).
const ZIGZAG: [usize; 64] = [
    0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11,
    18, 24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21,
    34, 37, 47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];

/// QOV_OP_DCT_SKIP (qov-types.ts) — the legacy skip-chain opcode.
const QOV_OP_DCT_SKIP: u8 = 0x52;

#[repr(align(16))]
struct A8([f32; 8]);

struct Tables {
    /// ROWS[x] = (lo, hi) with lane b of half h = M[x][4h + b]
    rows: [v128; 16],
    /// COLS[u] = (lo, hi) with lane x of half h = M[4h + x][u]
    cols: [v128; 16],
    /// S_FDCT[v] = (lo, hi), lane u of half h = ¼·Cv·Cu for u = 4h + b
    s_fdct: [v128; 16],
    /// Cu per lane index (lo, hi)
    cu_lo: v128,
    cu_hi: v128,
    /// CV values as scalars for folding
    cv: [f32; 8],
    /// f64 mirror of M for the scalar kernels (TS-parity anchor)
    m64: [[f64; 8]; 8],
}

fn cos_value(a: usize, b: usize) -> f64 {
    (((2 * a + 1) as f64) * (b as f64) * std::f64::consts::PI / 16.0).cos()
}

fn cu(b: usize) -> f64 {
    if b == 0 {
        1.0 / std::f64::consts::SQRT_2
    } else {
        1.0
    }
}

fn tables() -> &'static Tables {
    static T: OnceLock<Tables> = OnceLock::new();
    T.get_or_init(|| unsafe {
        let mut m64 = [[0f64; 8]; 8];
        for a in 0..8 {
            for b in 0..8 {
                m64[a][b] = cos_value(a, b);
            }
        }
        let load8 = |vals: [f32; 8]| -> [v128; 2] {
            let lo = A8([
                vals[0], vals[1], vals[2], vals[3], vals[0], vals[1], vals[2], vals[3],
            ]);
            let hi = A8([
                vals[4], vals[5], vals[6], vals[7], vals[4], vals[5], vals[6], vals[7],
            ]);
            [
                v128_load(lo.0.as_ptr() as *const v128),
                v128_load(hi.0.as_ptr() as *const v128),
            ]
        };
        let mut rows = [std::mem::zeroed::<v128>(); 16];
        let mut cols = [std::mem::zeroed::<v128>(); 16];
        let mut s_fdct = [std::mem::zeroed::<v128>(); 16];
        for a in 0..8 {
            let mut r = [0f32; 8];
            let mut c = [0f32; 8];
            for b in 0..8 {
                r[b] = m64[a][b] as f32;
                c[b] = m64[b][a] as f32;
            }
            let rl = load8(r);
            rows[a * 2] = rl[0];
            rows[a * 2 + 1] = rl[1];
            let cl = load8(c);
            cols[a * 2] = cl[0];
            cols[a * 2 + 1] = cl[1];
        }
        for v in 0..8 {
            let mut s = [0f32; 8];
            for u in 0..8 {
                s[u] = (0.25 * cu(v) * cu(u)) as f32;
            }
            let sl = load8(s);
            s_fdct[v * 2] = sl[0];
            s_fdct[v * 2 + 1] = sl[1];
        }
        let mut cuarr = [0f32; 8];
        for u in 0..8 {
            cuarr[u] = cu(u) as f32;
        }
        let cul = load8(cuarr);
        Tables {
            rows,
            cols,
            s_fdct,
            cu_lo: cul[0],
            cu_hi: cul[1],
            cv: {
                let mut cv = [0f32; 8];
                for v in 0..8 {
                    cv[v] = cu(v) as f32;
                }
                cv
            },
            m64,
        }
    })
}

/// `Math.round` semantics (half toward +∞) — NOT Rust's `round`
/// (ties-away) or `round_ties_even`.
#[inline]
fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

// ---------------------------------------------------------------------------
// Scalar kernels — f64, TS operation order. Correctness anchor.
// ---------------------------------------------------------------------------

pub fn fdct_block_scalar(block: &[f32; 64], out: &mut [f32; 64]) {
    let t = tables();
    for v in 0..8 {
        let cv = cu(v);
        for u in 0..8 {
            let cu_ = cu(u);
            let mut sum = 0f64;
            for y in 0..8 {
                for x in 0..8 {
                    sum += block[y * 8 + x] as f64 * t.m64[x][u] * t.m64[y][v];
                }
            }
            out[v * 8 + u] = (0.25 * cu_ * cv * sum) as f32;
        }
    }
}

/// Naive IDCT for residuals (no level shift, no clamp) — dct.ts
/// `inverseDCTRaw` in f64.
pub fn idct_raw_block_scalar(coeffs: &[f32; 64], out: &mut [f32; 64]) {
    let t = tables();
    for y in 0..8 {
        for x in 0..8 {
            let mut sum = 0f64;
            for v in 0..8 {
                let cv = cu(v);
                for u in 0..8 {
                    let cu_ = cu(u);
                    sum += cu_ * cv * coeffs[v * 8 + u] as f64 * t.m64[x][u] * t.m64[y][v];
                }
            }
            out[y * 8 + x] = (0.25 * sum) as f32;
        }
    }
}

// ---------------------------------------------------------------------------
// SIMD128 kernels — 4×f32 v128 lanes, f32 accumulation.
// ---------------------------------------------------------------------------

#[inline]
unsafe fn lane4(x: v128, i: usize) -> f32 {
    match i {
        0 => f32x4_extract_lane::<0>(x),
        1 => f32x4_extract_lane::<1>(x),
        2 => f32x4_extract_lane::<2>(x),
        _ => f32x4_extract_lane::<3>(x),
    }
}

/// Lane `i` (0..8) of an 8-wide value stored as a lo/hi v128 pair.
#[inline]
unsafe fn lane8(lo: v128, hi: v128, i: usize) -> f32 {
    if i < 4 {
        lane4(lo, i)
    } else {
        lane4(hi, i - 4)
    }
}

/// forwardDCT, two separable passes, no transpose:
/// r[y] (lane u) = Σx splat(B[y][x])·ROWS[x]   — ROWS[x] lane u = M[x][u]
/// o[v] (lane u) = S_FDCT[v]·Σy splat(M[y][v])·r[y]
pub fn fdct_block_simd(block: &[f32; 64], out: &mut [f32; 64]) {
    let t = tables();
    unsafe {
        let mut r = [std::mem::zeroed::<v128>(); 16];
        for y in 0..8 {
            let row = &block[y * 8..y * 8 + 8];
            let mut acc_lo = f32x4_splat(0.0);
            let mut acc_hi = f32x4_splat(0.0);
            for x in 0..8 {
                let s = f32x4_splat(row[x]);
                acc_lo = f32x4_add(acc_lo, f32x4_mul(s, t.rows[x * 2]));
                acc_hi = f32x4_add(acc_hi, f32x4_mul(s, t.rows[x * 2 + 1]));
            }
            r[y * 2] = acc_lo;
            r[y * 2 + 1] = acc_hi;
        }
        for v in 0..8 {
            let mut acc_lo = f32x4_splat(0.0);
            let mut acc_hi = f32x4_splat(0.0);
            for y in 0..8 {
                let m = f32x4_splat(lane8(t.rows[y * 2], t.rows[y * 2 + 1], v));
                acc_lo = f32x4_add(acc_lo, f32x4_mul(m, r[y * 2]));
                acc_hi = f32x4_add(acc_hi, f32x4_mul(m, r[y * 2 + 1]));
            }
            acc_lo = f32x4_mul(acc_lo, t.s_fdct[v * 2]);
            acc_hi = f32x4_mul(acc_hi, t.s_fdct[v * 2 + 1]);
            for u in 0..8 {
                out[v * 8 + u] = lane8(acc_lo, acc_hi, u);
            }
        }
    }
}

/// inverseDCTRaw, two separable passes, no transpose:
/// t[v] (lane x) = Σu splat(Cu·X[v][u])·COLS[u] — COLS[u] lane x = M[x][u]
/// o[y] (lane x) = Σv splat(¼·Cv·M[y][v])·t[v]
pub fn idct_raw_block_simd(coeffs: &[f32; 64], out: &mut [f32; 64]) {
    let t = tables();
    unsafe {
        let mut tmp = [std::mem::zeroed::<v128>(); 16];
        for v in 0..8 {
            let crow = &coeffs[v * 8..v * 8 + 8];
            let mut acc_lo = f32x4_splat(0.0);
            let mut acc_hi = f32x4_splat(0.0);
            for u in 0..8 {
                let c = f32x4_splat(lane8(t.cu_lo, t.cu_hi, u) * crow[u]);
                acc_lo = f32x4_add(acc_lo, f32x4_mul(c, t.cols[u * 2]));
                acc_hi = f32x4_add(acc_hi, f32x4_mul(c, t.cols[u * 2 + 1]));
            }
            tmp[v * 2] = acc_lo;
            tmp[v * 2 + 1] = acc_hi;
        }
        for y in 0..8 {
            let mut acc_lo = f32x4_splat(0.0);
            let mut acc_hi = f32x4_splat(0.0);
            for v in 0..8 {
                let m = f32x4_splat(0.25 * t.cv[v] * lane8(t.rows[y * 2], t.rows[y * 2 + 1], v));
                acc_lo = f32x4_add(acc_lo, f32x4_mul(m, tmp[v * 2]));
                acc_hi = f32x4_add(acc_hi, f32x4_mul(m, tmp[v * 2 + 1]));
            }
            for x in 0..8 {
                out[y * 8 + x] = lane8(acc_lo, acc_hi, x);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Quantize + run-length emit — the writeDctBlock (eg = false) port, shared
// by both flavors. RLE bytes: BE u16 DC, (run<<4|size) + magnitude bytes,
// 0xF0 zero-run escapes, 0x00 EOB.
// ---------------------------------------------------------------------------

#[inline]
fn q_of(prod: f64) -> i64 {
    if prod > -1.0 && prod < 1.0 {
        0
    } else {
        js_round(prod) as i64
    }
}

#[inline]
fn magnitude_size(q: i64) -> usize {
    if (-128..=127).contains(&q) {
        1
    } else if (-32768..=32767).contains(&q) {
        2
    } else if (-8388608..=8388607).contains(&q) {
        3
    } else {
        4
    }
}

pub fn quant_rle_block(coeffs: &[f32; 64], quant: &[u8; 64], scale: f64, out: &mut Vec<u8>) {
    let dc_val = js_round(coeffs[0] as f64 * scale / quant[0] as f64) as i64;
    out.push(((dc_val >> 8) & 0xff) as u8);
    out.push((dc_val & 0xff) as u8);

    let mut zero_run: u32 = 0;
    for k in 1..64 {
        let z = ZIGZAG[k];
        let prod = coeffs[z] as f64 * scale / quant[z] as f64;
        let q_val = q_of(prod);
        if q_val == 0 {
            zero_run += 1;
            continue;
        }
        while zero_run >= 16 {
            out.push(0xF0);
            zero_run -= 16;
        }
        let size = magnitude_size(q_val);
        out.push(((zero_run << 4) | size as u32) as u8);
        for sh in (0..size).rev() {
            out.push(((q_val >> (8 * sh)) & 0xff) as u8);
        }
        zero_run = 0;
    }
    out.push(0x00); // EOB
}

/// Dequantized coefficients for the reconstruction pass (writeDctBlock
/// recCoeffs — same products, mirrored).
pub fn dequant_block(coeffs: &[f32; 64], quant: &[u8; 64], scale: f64, rec: &mut [f32; 64]) {
    let dc_val = js_round(coeffs[0] as f64 * scale / quant[0] as f64);
    rec[0] = (dc_val * quant[0] as f64 / scale) as f32;
    for k in 1..64 {
        let z = ZIGZAG[k];
        let prod = coeffs[z] as f64 * scale / quant[z] as f64;
        let q_val = q_of(prod);
        rec[z] = (q_val as f64 * quant[z] as f64 / scale) as f32;
    }
}

// ---------------------------------------------------------------------------
// Plane pipeline — block loop over a plane (the per-frame shape the encoder
// runs): gather → FDCT → quant+RLE → dequant → IDCTRaw. The reconstruction
// is computed (real per-block cost) but the plane is not written back — the
// spike kernel stays pure; intra prediction and skip logic stay TS-side.
// ---------------------------------------------------------------------------

fn encode_plane_pipeline(
    plane: &[u8],
    w: usize,
    h: usize,
    quant: &[u8; 64],
    scale: f64,
    out: &mut Vec<u8>,
    simd: bool,
) {
    let blocks_x = w.div_ceil(8);
    let blocks_y = h.div_ceil(8);
    let mut block = [0f32; 64];
    let mut coeffs = [0f32; 64];
    let mut rec_coeffs = [0f32; 64];
    let mut rec = [0f32; 64];

    for by in 0..blocks_y {
        for bx in 0..blocks_x {
            let x0 = bx * 8;
            let y0 = by * 8;
            for yy in 0..8usize {
                for xx in 0..8usize {
                    let px = x0 + xx;
                    let py = y0 + yy;
                    block[yy * 8 + xx] = if px < w && py < h {
                        plane[py * w + px] as f32
                    } else {
                        0.0
                    };
                }
            }
            if simd {
                fdct_block_simd(&block, &mut coeffs);
            } else {
                fdct_block_scalar(&block, &mut coeffs);
            }
            quant_rle_block(&coeffs, quant, scale, out);
            dequant_block(&coeffs, quant, scale, &mut rec_coeffs);
            if simd {
                idct_raw_block_simd(&rec_coeffs, &mut rec);
            } else {
                idct_raw_block_scalar(&rec_coeffs, &mut rec);
            }
            std::hint::black_box(&rec);
        }
    }
}

// ---------------------------------------------------------------------------
// wasm-bindgen exports
// ---------------------------------------------------------------------------

/// Persistent plane encoder: output bytes stay in wasm memory (no per-call
/// cross-boundary copy). After [`PlaneEncoder::encode`], read them with a
/// Uint8Array view over [`PlaneEncoder::out_ptr`] / [`PlaneEncoder::out_len`]
/// (fetch the pointer AFTER encode — the Vec may have reallocated).
/// The pointer stays valid until the next encode call.
///
/// Kept alongside [`PlanePFrameCoder`] as the KERNEL-test surface: the
/// byte-identity anchor exercises the raw FDCT/quant/RLE/IDCT pipeline on
/// plain pixel blocks (no residuals) — production code uses the P-frame
/// coder only.
#[wasm_bindgen]
pub struct PlaneEncoder {
    out: Vec<u8>,
    simd: bool,
}

#[wasm_bindgen]
impl PlaneEncoder {
    #[wasm_bindgen(constructor)]
    pub fn new(simd: bool) -> PlaneEncoder {
        PlaneEncoder {
            out: Vec::new(),
            simd,
        }
    }

    /// Encodes one plane: gather → FDCT → quant+RLE → dequant → IDCTRaw.
    /// Output replaces the previous frame's bytes.
    pub fn encode(&mut self, plane: &[u8], w: u32, h: u32, quant: &[u8], scale: f64) {
        let q: [u8; 64] = quant
            .get(..64)
            .and_then(|s| s.try_into().ok())
            .unwrap_or([16; 64]);
        self.out.clear();
        encode_plane_pipeline(
            plane,
            w as usize,
            h as usize,
            &q,
            scale,
            &mut self.out,
            self.simd,
        );
    }

    pub fn out_ptr(&self) -> *const u8 {
        self.out.as_ptr()
    }

    pub fn out_len(&self) -> usize {
        self.out.len()
    }

    /// Copies the current output into `dst` (caller-owned buffer, reusable
    /// across frames). Returns the number of bytes copied — keep this call
    /// OUT of measured encode timings; it is the boundary readback.
    pub fn out_copy(&self, dst: &mut [u8]) -> usize {
        let n = dst.len().min(self.out.len());
        dst[..n].copy_from_slice(&self.out[..n]);
        n
    }
}

// ---------------------------------------------------------------------------
// P-frame plane coder (the shipped encoder configuration: legacy grammar —
// no exp-Golomb, no structured planes, no intra-refresh bands, no motion).
// Mirrors QovEncoder.encodePlaneDct byte-for-byte: per block, residual vs
// prev → diffSum skip threshold (32 + qp·16) → [0x52][count] skip chains,
// or [op][0x40+qpΔ][DC u16 BE][RLE][EOB] with SIMD FDCT/quant/RLE/dequant/
// IDCT reconstruction; next = clamp(prev + rec).
// ---------------------------------------------------------------------------

/// P-frame plane coder: output bytes stay in wasm memory (no per-call
/// cross-boundary copy) alongside the reconstructed `next` plane, which the
/// caller needs as the next frame's reference. Read both via the copy
/// methods AFTER encode (pointers are stable until the next encode).
#[wasm_bindgen]
pub struct PlanePFrameCoder {
    out: Vec<u8>,
    next: Vec<u8>,
}

#[wasm_bindgen]
impl PlanePFrameCoder {
    #[wasm_bindgen(constructor)]
    pub fn new() -> PlanePFrameCoder {
        PlanePFrameCoder {
            out: Vec::new(),
            next: Vec::new(),
        }
    }

    /// Encodes one plane (legacy grammar). `op_type`: 0x50 luma / 0x51 chroma.
    pub fn encode(
        &mut self,
        curr: &[u8],
        prev: &[u8],
        w: u32,
        h: u32,
        quant: &[u8],
        scale: f64,
        op_type: u8,
        qp_current: u32,
        qp_delta: i32,
    ) {
        let q: [u8; 64] = quant
            .get(..64)
            .and_then(|s| s.try_into().ok())
            .unwrap_or([16; 64]);
        let w = w as usize;
        let h = h as usize;
        let blocks_x = w.div_ceil(8);
        let blocks_y = h.div_ceil(8);
        let skip_threshold = 32.0 + (qp_current as f64) * 16.0;
        // Defense-in-depth: a caller passing a plane shorter than w×h must
        // degrade, never trap (a wasm panic kills the whole tab).
        let plane_len = curr.len().min(prev.len()).min(w * h);

        self.out.clear();
        self.next.clear();
        self.next.resize(plane_len, 0);

        let mut block = [0f32; 64];
        let mut coeffs = [0f32; 64];
        let mut rec_coeffs = [0f32; 64];
        let mut rec = [0f32; 64];
        let mut skip_count: u32 = 0;

        for by in 0..blocks_y {
            for bx in 0..blocks_x {
                let x0 = bx * 8;
                let y0 = by * 8;

                // 1. residual + diffSum (zero padding for partial blocks)
                let mut diff_sum = 0f64;
                for yy in 0..8usize {
                    for xx in 0..8usize {
                        let px = x0 + xx;
                        let py = y0 + yy;
                        let idx = py * w + px;
                        if px >= w || py >= h || idx >= plane_len {
                            block[yy * 8 + xx] = 0.0;
                            continue;
                        }
                        let res = curr[idx] as f64 - prev[idx] as f64;
                        block[yy * 8 + xx] = res as f32;
                        diff_sum += res.abs();
                    }
                }

                // 2. threshold skip: reconstruct by copying prev
                if diff_sum < skip_threshold {
                    skip_count += 1;
                    for yy in 0..8usize {
                        let py = y0 + yy;
                        if py >= h {
                            continue;
                        }
                        for xx in 0..8usize {
                            let px = x0 + xx;
                            if px >= w {
                                continue;
                            }
                            let idx = py * w + px;
                            self.next[idx] = prev[idx];
                        }
                    }
                    continue;
                }

                // flush skips (QovEncoder.flushDctSkips, legacy form)
                while skip_count > 0 {
                    self.out.push(QOV_OP_DCT_SKIP);
                    let count = skip_count.min(255);
                    self.out.push(count as u8);
                    skip_count -= count;
                }

                // 3. FDCT → quant+RLE → dequant → IDCT
                fdct_block_simd(&block, &mut coeffs);
                quant_rle_block_with_header(&coeffs, &q, scale, op_type, qp_delta, &mut self.out);
                dequant_block(&coeffs, &q, scale, &mut rec_coeffs);
                idct_raw_block_simd(&rec_coeffs, &mut rec);

                // 4. next = clamp(prev + rec)
                for yy in 0..8usize {
                    let py = y0 + yy;
                    if py >= h {
                        continue;
                    }
                    for xx in 0..8usize {
                        let px = x0 + xx;
                        if px >= w {
                            continue;
                        }
                        let idx = py * w + px;
                        // f64 sum mirrors the TS `prev[idx] + res` (f64 store
                        // into Uint8Array truncates — `as u8` matches).
                        let v = prev[idx] as f64 + rec[yy * 8 + xx] as f64;
                        self.next[idx] = v.max(0.0).min(255.0) as u8;
                    }
                }
            }
        }

        // flush final skips
        while skip_count > 0 {
            self.out.push(QOV_OP_DCT_SKIP);
            let count = skip_count.min(255);
            self.out.push(count as u8);
            skip_count -= count;
        }
    }

    pub fn out_ptr(&self) -> *const u8 {
        self.out.as_ptr()
    }

    pub fn out_len(&self) -> usize {
        self.out.len()
    }

    /// Copies the coded byte stream into `dst` (caller-owned, reusable).
    pub fn out_copy(&self, dst: &mut [u8]) -> usize {
        let n = dst.len().min(self.out.len());
        dst[..n].copy_from_slice(&self.out[..n]);
        n
    }

    /// Copies the reconstructed plane into `dst` (dst.len() >= plane size).
    pub fn next_copy(&self, dst: &mut [u8]) -> usize {
        let n = dst.len().min(self.next.len());
        dst[..n].copy_from_slice(&self.next[..n]);
        n
    }
}

/// writeDctBlock (eg = false, structured = false) full emit: op byte +
/// bias-64 qp-delta byte, BE u16 DC, RLE, EOB. qpΔ = 0x40 + (dctQp −
/// dctQpBase) — zero unless a mid-stream setQuality moved the working qp
/// (the decoder follows the byte, spec §3.4.2).
#[inline]
fn quant_rle_block_with_header(
    coeffs: &[f32; 64],
    quant: &[u8; 64],
    scale: f64,
    op_type: u8,
    qp_delta: i32,
    out: &mut Vec<u8>,
) {
    out.push(op_type);
    out.push((0x40 + qp_delta) as u8);
    quant_rle_block(coeffs, quant, scale, out);
}

#[wasm_bindgen]
pub fn build_info() -> String {
    "qov-wasm 0.1.0 (simd128)".to_string()
}

/// Single-block FDCT (simd flavor) — micro-level TS comparison.
#[wasm_bindgen]
pub fn fdct_block(block: &[f32], out: &mut [f32]) {
    let b: [f32; 64] = block
        .get(..64)
        .and_then(|s| s.try_into().ok())
        .unwrap_or([0.0; 64]);
    let mut c = [0f32; 64];
    fdct_block_simd(&b, &mut c);
    if let Some(dst) = out.get_mut(..64) {
        dst.copy_from_slice(&c);
    }
}
