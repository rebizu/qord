# Plan: Honest Adaptation — Manual Rung Override, Low-BW Badge, DTX Stats

Track: honest-adaptation_20260923 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Server — re-SUBSCRIBE updates rung in place (C#, TDD) [checkpoint: 28c0798]

- [x] Task: Write failing xUnit loopback tests — re-SUBSCRIBE on a
  subscribed sid updates the rung (auto→pinned, pinned→pinned,
  pinned→auto) with `OK`; unknown sid / unauthenticated still ERR
- [x] Task: Implement in-place rung update (Room.Publication /
  Room.Subscribe) to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client — manual override in VideoReceiver (TS, TDD) [checkpoint: 2b1fb1a]

- [x] Task: Write failing node tests — setRungMode(peer, 'auto'|1|2):
  pinned mode suppresses adaptRung under loss, auto resumes it, manual
  switch sends re-SUBSCRIBE + KEYFRAMEREQ
- [x] Task: Implement override + suppression in video-receiver to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: UI — per-tile picker, cause badge, DTX completion [checkpoint: gate]

- [x] Task: Per-tile rung picker (auto · 160×120 · native) wired to
  setRungMode; cause badge (`low bw — 160×120` / `pinned …`) rendered
  from VideoTileStats alongside rung·kbps·loss
- [x] Task: VoicePanel machinery — suppression ratio + packets-dropped-
  by-loss readouts from existing session counters (drop counter was
  already rendered; ratio added)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate [checkpoint: gate]

- [x] Task: Gate verification — acceptance criteria 1–5 from spec.md:
  loopback transitions, pinned suppression tests, badge rendering, DTX
  readouts, full battery (selftest, dotnet, protocol, `pnpm -r build`) +
  live browser pass (pin, force loss, resume auto)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

## Phase: Review Fixes
- [x] Task: Apply review suggestions (03fc153)
  - Medium: screen tiles wore camera numbers (rung 2 is half-scale, rung 1
    is 1080-capped) — kind-aware badge/picker copy (high/low), node-tested
  - Low recorded: misleading 'unauth' test variable; single-rung pin edge
