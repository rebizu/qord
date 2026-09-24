# Plan: Watch-Together — Synchronized QOV Playback via the SFU

Track: watch-together_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Wire — watch session, presenter rules, backfill (dual contract, one commit) [checkpoint: 69bc082]

- [x] Task: Write failing xUnit loopback tests — WATCH_START member/room
  validation + ERR on double-start; presenter TS relay with server `at=`
  stamp; non-presenter TS/STOP/TAKE ERR; TAKE to a room member moves
  control (old presenter ERRs after); presenter disconnect ends with
  WATCH_STOP; backfill WATCH line after PUBS for late joiners
- [x] Task: Implement WatchRegistry (per-room in-memory session) +
  SfuVerbs/SfuLines/WebSocketSession cases + @qord/protocol verbs/parse +
  golden fixture — TS tests green in the SAME commit (drift gate)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Sync math + watch stage UI [checkpoint: c6d5090]

- [x] Task: Write failing node tests for the sync math (@qord/protocol
  watch.ts): expected position under playing/paused, drift threshold
  correction, presenter heartbeat cadence helper
- [x] Task: Implement WatchStage.svelte (stage above chat: canvas,
  play/pause/seek, follow state "controlled by X", lazy byte load on
  click, drift auto-correct, presenter heartbeat) + "watch together"
  action in the recordings panel + handover picker; wire into Chat.svelte
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate [checkpoint: gate-mark]

- [x] Task: Gate verification — acceptance criteria 1–4: loopback matrix,
  live pass (browser presenter + scripted follower observing WATCH
  relays; handover; fresh-join backfill), sync unit suite, full battery
  (selftest, dotnet, protocol, `pnpm -r build`)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

Gate note: battery green (selftest, dotnet 208/208, protocol 128 incl.
watch sync, clip-player + voice suites). Live: scripted follower observed
WATCH_START broadcast, backfill WATCH on fresh join, presenter-disconnect
WATCH_STOP. Tile visual pass owner-run (real devices)."
## Phase: Review Fixes
- [x] Task: Apply review suggestions (5add68a)
  - Medium: presenter heartbeat interval leaked past unmount — effect with
    cleanup
  - Recorded not applied: stage has no audio playback (parity with the
    replay player); in-progress recordings watch with duration = on-disk
