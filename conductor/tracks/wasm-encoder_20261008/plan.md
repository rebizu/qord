# Plan: WASM Video Encoder + Third Rung

Track: `wasm-encoder_20261008` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). packages/qov stays verbatim; parity is the gate.
Rung=3 lands as golden fixture + BOTH sides + docs/PROTOCOL.md in ONE commit.

## Phase 0: Spike — measure before committing [no code ships] [checkpoint: 6ad0a87]

- [x] Task: Rust crate skeleton (wasm-pack, SIMD128) porting the DCT +
  quantize + run-length hot loops; microbench vs the TS loops on fixture
  frames; full-frame times at 640×480 and 320×240; report into
  `notes/spike.md` with the LOCKED capture-mode targets and the three-rung
  budget verdict (spec: adaptive/three-rung ship-behavior depends on this) — 8f23c3e
- [x] Task: tech-stack.md dated note (Rust + wasm-pack join the stack);
  Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 1: packages/qov-wasm + parity harness (Red) [checkpoint: 5ea3fdd]

- [x] Task: Scaffold `packages/qov-wasm` (workspace package, wasm-pack build
  wired into pnpm -r build); node parity harness tests FAILING first: fixture
  pixel matrices → TS encoder vs WASM encoder → QovStreamingDecoder → pixels
  within lossy epsilon; chunk-stream shape equality (framing, CONFIG header) — 5ea3fdd
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Rust port to parity (Green) [checkpoint: 2414325]

- [x] Task: Port the hot loops until the parity harness passes on the full
  fixture set (decode-equivalent, not byte-identical — lossy epsilon);
  bindings shaped like the encoder surface VideoSender consumes; TS
  reference untouched; `npm run selftest` stays green — 2414325
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Third rung — wire (dual contract, one commit) [checkpoint: f7e795e]

- [x] Task: Write failing tests — golden transcript fixture gains rung=3
  lines (PUBLISH video rung=3, PUBLISHED/PUBS passthrough, SUBSCRIBE rung=3)
  executed by BOTH @qord/protocol and Qord.Sfu.Tests; server tests:
  rung=3 accepted + routed count-agnostically, rung=4+ still ERR — bc65d23
- [x] Task: Implement rung=3 acceptance (additive; 1|2 semantics untouched);
  extend @qord/protocol; docs/PROTOCOL.md SAME commit — f7e795e
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Client — capture modes, adaptive, three-rung UI

- [x] Task: VideoSender: capture modes (320×240@15, 320×240@30, 640×480@15,
  adaptive) behind the WASM path (TS fallback when wasm unavailable);
  measured encode time feeds the honest-adaptation seam; manual override
  suppresses (RungOverride precedent); settings surface for the mode — 43b5abd abfb30c
- [x] Task: RungPicker three rungs; badges `rung 3 · …`; viewer downgrade
  path for 640×480 tiles; survival mode regression-checked (low-rung-only
  topology untouched) — 43b5abd abfb30c
- [x] Task: Node tests for the adaptive selector (rolling window, mode
  switches, override suppression); Phase Verification & Checkpoint
  (Refer to workflow.md) — 43b5abd

## Phase 5: Gates + docs + close [checkpoint: 045c58d]

- [x] Task: Live gate (tools/gate): adaptive publisher at 640×480@15
  sustained (no tab crash — the M2 failure mode), three viewers on rungs
  1/2/3 simultaneously, badges honest, forced loss drops viewed rung;
  machinery panel shows encode time — 045c58d
- [x] Task: Full battery (`npm run selftest`, `dotnet test server/Qord.slnx`,
  `pnpm -r build`); README video section + GUIDE updated (30 fps cap note
  superseded); AGENTS.md track notes; Phase Verification & Checkpoint
  (Refer to workflow.md) — 045c58d

## Phase: Review Fixes
- [x] Task: Apply review suggestions — 5ca045d
