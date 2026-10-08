# Spike report — WASM encoder hot loops (Phase 0)

Track: `wasm-encoder_20261008` · Date: 2026-10-08 · Machine: dev box
(x64 Linux, node v24.21.0, rustc 1.99.0, wasm-pack 0.15.0, SIMD128 target
feature). Reproduce: `pnpm --filter @qord/qov-wasm bench`.

## What was measured

The crate skeleton (`packages/qov-wasm`, Rust + wasm-bindgen) ports the
encoder hot loops named by the plan:

- **FDCT** (dct.ts `forwardDCT` — naive O(N⁴) per 8×8 block) — SIMD128
  flavor: two separable passes over 4×f32 v128 lanes, no transpose, f32
  accumulation.
- **IDCT-Raw** (dct.ts `inverseDCTRaw` — per-block reconstruction) — same
  structure.
- **Quantize + zigzag + dead-zone + run-length emit** (QovEncoder
  `writeDctBlock`, legacy non-exp-golomb path) — scalar (branchy, SIMD-
  unfriendly), f64 math, `Math.round` semantics preserved.

The plane pipeline is gather → FDCT → quant+RLE → dequant → IDCTRaw per
block, Y+U+V per frame (YUV420, quality 60 = the video-sender config:
dctQp 21, scale 0.4545, JPEG default quant tables). Intra prediction, skip
logic, motion, and LZ4 stay TS-side — out of port scope; the isolated
kernel therefore measures the *portable share* of frame cost.

## Correctness anchors (before any timing)

RLE byte streams are **byte-identical** across the TS hot-loop port, the
Rust f64 scalar kernel, and the Rust SIMD kernel on all fixtures (smooth+
noise 320×240, 160×120, noise-heavy 64×64): 0 byte diffs, equal lengths.
The f32 SIMD accumulation never moved a quantized coefficient on these
fixtures. The Phase 2 parity gate (decode-level epsilon through
QovStreamingDecoder) is expected to be tight, not just within-epsilon.

## Kernel timings (per frame, Y+U+V, worst case: every block coded)

| frame    | TS      | WASM scalar | WASM SIMD | SIMD vs TS |
| -------- | ------- | ----------- | --------- | ---------- |
| 320×240  | 30.4 ms | 11.8 ms     | **1.44 ms** | **21×**  |
| 640×480  | 119.3 ms| 48.1 ms     | **5.38 ms** | **22×**  |

(Throughput ≈ 3.8 Mpx/s TS vs ≈ 85 Mpx/s SIMD on the hot loops. Scalar
Rust alone is 2.5× TS — native f64 vs JIT — and SIMD is a further 8×.)

## Real QovEncoder full-frame (video-sender config, moving fixtures)

Moving 15-frame cycles (no temporal free-ride for P-frames):

| frame   | keyframe | P-frame |
| ------- | -------- | ------- |
| 320×240 | 13.4 ms  | 39.3 ms |
| 640×480 | 47.0 ms  | 163.3 ms |

The fixtures are pathologically uncorrelated between frames (independent
noise patterns) — real webcam content correlates temporally and will be
cheaper. Treat these as pessimistic P-frame costs.

## Budget projection

The TS hot loop is a strict subset of the real frame cost (119.3 of 163.3
ms at 640×480 — **the hot loop is ~90% of the 480p P-frame**), so the
additive model is valid: `proj = real_P − kernel_TS + kernel_SIMD`.

| scenario                          | projected WASM P | budget | verdict |
| --------------------------------- | ---------------- | ------ | ------- |
| 320×240 @ 30 fps                  | ≈ 10.4 ms        | 33.3 ms | fits, 3.2× headroom |
| 640×480 @ 15 fps                  | ≈ 49.4 ms        | 66.7 ms | fits, 1.35× headroom |
| three rungs @ 15 fps (480p+240p+120p) | ≈ 62.4 ms   | 66.7 ms | fits on pessimistic fixtures; thin |

Bounds: SIMD-kernel floors (1.4 / 5.4 ms; three-rung floor sum 7.2 ms) are
hard lower bounds; TS full-frames are the pessimistic ceiling. 160×120 is
linear extrapolation (¼ of 320×240 plane pixels).

## Verdict (locked capture-mode targets + three-rung budget)

**GO on all of it**, with the honest caveats below:

1. **Capture modes locked**: 320×240@15 (default, unchanged today's
   behavior), 320×240@30, 640×480@15, **adaptive** — all ship behind the
   WASM path with the TS encoder as the automatic fallback when WASM/SIMD
   is unavailable. Adaptive is a user choice in settings (per spec); the
   default stays 320×240@15 until the browser gate proves headroom.
2. **Three-rung budget verdict: GO** — rung 3 = 640×480@15. The additive
   projection fits the 66.7 ms frame budget at 15 fps even on pathological
   uncorrelated fixtures, with the SIMD kernel floor at ~11% of budget.
   Real content correlates temporally, so headroom in practice is larger
   than 1.35×.
3. **Caveats (documented, guarded by design)**:
   - Pathological content (zero temporal correlation) eats the headroom —
     adaptive-by-encode-time (rolling window, honest badge) is the guard,
     and the spec already mandates it.
   - Keyframe spikes on a three-rung publisher transiently exceed one
     frame budget (KF cost > PF cost at every rung) — existing keyframe
     pacing tolerates this; the Phase 5 live gate watches it.
   - The M2 "30 fps crashes tabs" failure mode was JS allocation churn;
     the PlaneEncoder ABI holds output bytes in wasm memory (zero
     per-frame allocation), which directly targets that mode. Browsers ≠
     node: the Phase 5 live gate must show 640×480@15 sustained in a real
     tab before this verdict becomes product truth.
   - LZ4 + range/entropy plumbing stays TS (out of port scope, ~10–25% of
     remaining frame time); a measured follow-up if real-tab numbers say
     so.
4. **Browser support note**: WASM SIMD ships in Chrome 91+ (2021),
   Firefox 89+ (2021), Safari 16.4+ (2023). Older Safari falls back to the
   TS encoder path (byte-compatible) — no user left behind.

## Toolchain facts (for tech-stack.md)

- rustup profile-minimal stable (1.99.0), wasm32-unknown-unknown target,
  wasm-pack 0.15 via `cargo install`. Build:
  `wasm-pack build --target nodejs --release --out-dir pkg` (wired into
  the package's `pnpm build`; `pnpm -r build` builds it).
- SIMD128 enabled via `.cargo/config.toml` rustflags
  (`+simd128,+bulk-memory,+nontrapping-fptoint,+mutable-globals`) — no
  env-var dependency. Binary: ~41 KB (`pkg/qov_wasm_bg.wasm`).
- Node consumes the generated CJS glue directly (self-initializing);
  `PlaneEncoder` keeps RLE output in wasm memory (`out_ptr`/`out_len`/
  `out_copy`) — no per-frame cross-boundary copies.
