# Spec: WASM Video Encoder + Third Rung (`wasm-encoder_20261008`)

## Overview

The pure-TS QOV encoder caps camera capture at 320×240 @ ~15 fps (30 fps
dual-rung crashes tabs — M2 notes). That ceiling is the product's real
quality limit, so v1.1 leads with it (docs/ROADMAP.md v1.1, owner decisions
2026-10-08): port the encoder's hot loops to Rust compiled to WASM SIMD128
(wasm-pack), ship **both** 640×480 @ 15 fps and 320×240 @ 30 fps as capture
modes with an **adaptive** mode that picks by measured encode time, and grow
the simulcast ladder to **three rungs** (owner decision: third rung, not
in-place upgrade). The SFU stays envelope-only — rungs are just numbers.

## Functional Requirements

### packages/qov-wasm (new package, parity-gated)

- Rust crate exporting the encoder hot path (DCT, quantization, RGB op
  stream emission) with SIMD128; built via wasm-pack; TS bindings wrap it
  behind the same shape the VideoSender already consumes (chunk in → QOV
  chunk bytes out).
- **packages/qov stays verbatim** (qov-sp extraction rule): the WASM module
  is a new package, not a modification. tech-stack.md gets the dated note
  (Rust/wasm-pack joins the stack — workflow rule 2).
- **Parity gate**: for a fixed pixel matrix, the WASM encoder's frame must
  decode (via QovStreamingDecoder) to pixels within the lossy-mode epsilon
  of the TS encoder's frame for the same settings; a node gate runs TS vs
  WASM on a fixture set and fails on divergence. The TS encoder remains the
  conformance reference; selftest stays green and untouched.
- WASM is web-only until proven: node gates run it (wasm-pack target
  nodejs-compatible), but the server/bot paths keep the TS encoder.

### Capture modes + adaptive selection

- Capture modes: 320×240 @ 15 (today), 320×240 @ 30, 640×480 @ 15, and
  **adaptive** (default for new installs? — no: adaptive is a user choice in
  settings, default remains today's behavior until the spike proves
  headroom).
- Adaptive rides the existing honest-adaptation seam: measured per-frame
  encode time (rolling window) drives mode selection locally; the choice is
  visible in the tile badge/machinery panel (honesty is the brand — no
  silent switches). Manual override suppresses adaptation (RungOverride
  precedent, per-tile).
- getUserMedia constraints updated accordingly; the 30 fps cap note in
  AGENTS.md (M2) is superseded by the spike results and updated same-commit.

### Third rung (wire, both sides, one commit)

- Ladder: rung 3 = 640×480 (highest), rung 1 = 320×240, rung 2 = 160×120
  (existing semantics untouched — additive rung=3 only).
- Server: `PUBLISH <sid> video rung=1|2` accepts `rung=1|2|3` (additive);
  PUBLISHED/PUBS/SUBSCRIBE passthrough whatever the publisher declared;
  keyframe gating and rung-keyed routing are count-agnostic already (map
  keyed by rung) — verified by tests, not assumed.
- Golden transcript fixture gains rung=3 lines; BOTH sides + docs/PROTOCOL.md
  in the same commit (non-negotiable house rule).
- Client: RungPicker offers three rungs; badges render `rung 3 · …`;
  survival mode unaffected (it allocates the low rung only — topology
  untouched); the viewer side accepts any published rung (downgrade path:
  a 640×480 tile viewed at rung 2/1 scales down — existing rung-switch
  machinery).
- Encode budget: three-rung simulcast (640×480 + 320×240 + 160×120) must fit
  the measured WASM budget at 15 fps on the spike's reference machine; if
  the spike says otherwise, three-rung ships behind the adaptive mode only
  (spike output decides, documented in the track notes).

## Acceptance Criteria

1. Spike report (track notes): SIMD vs TS microbenchmarks on the hot loops,
   measured full-frame times at 640×480/320×240, and the locked capture-mode
   targets.
2. Parity gate green: WASM frames decode-equivalent to TS frames across the
   fixture set (node, CI-runnable).
3. Golden fixture with rung=3 green on BOTH sides + PROTOCOL.md, one commit.
4. Browser gate: publisher on adaptive mode at 640×480 — viewers on all
   three rungs simultaneously (three test clients); badge shows the truth;
   forced loss drops the viewed rung per the existing picker; survival mode
   unaffected.
5. Live gate: 640×480 @ 15 fps sustained publish (no tab crash — the M2
   failure mode) on the reference machine, encode-time visible in the
   machinery panel.
6. Full battery + selftest green; docs (README video section, GUIDE) updated.

## Out of Scope

Server-side transcoding (SFU stays envelope-only); threading/SharedArrayBuffer
(COOP/COEP deployment cost — SIMD first, threads are a measured follow-up);
third rung on screen share specifically (screen share gains follow the same
ladder automatically); mobile.
