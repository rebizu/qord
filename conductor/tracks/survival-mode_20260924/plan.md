# Plan: Survival Mode — First-Class Low-Bandwidth Toggle

Track: survival-mode_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Decision logic (TDD, node) [checkpoint: de49423]

- [x] Task: Write failing voice-suite tests — survival global override
  beats any per-tile pin and restores it when off; effectiveRung mapping
  (camera 160×120, screen low); publish-topology decision: single low
  sid when on, dual-rung when off, plus the live-switch transitions
  (unpublish native on enable, re-publish native on disable)
- [x] Task: Implement SurvivalMode in @qord/voice (global flag +
  effectiveMode(key) + publishTopology()); VideoReceiver/VideoSender
  compose it; suite green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Sender/receiver wiring + UI [checkpoint: 6685798]

- [x] Task: Wire the sender (publish single low sid when on; live
  UNPUBLISH native / re-PUBLISH with CONFIG + keyframe on toggle) and
  the receiver (effective mode → re-SUBSCRIBE on toggle); VoicePanel
  top-level toggle with tagline, survival badges, disabled per-tile
  pickers; localStorage persistence applied at session start
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate [checkpoint: gate-mark]

- [x] Task: Gate verification — acceptance criteria 1–4: unit suite,
  live two-party pass (viewer re-subscribes low, publisher PUBS drops to
  single sid and back, reload persistence), UI checks, full battery
  (selftest, dotnet, protocol, voice, `pnpm -r build`)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

Gate note: battery green (selftest, dotnet 205/205, voice+survival,
protocol 120, builds). The tile/topology visual pass needs real
mic+camera — owner-run per M2/M3 precedent; wire behavior is
golden-pinned and the decision logic is unit-green.
## Phase: Review Fixes
- [x] Task: Apply review suggestions (23b1154)
  - High: rung envelope closures captured the original sid — retarget
    could not move the live stream; writer now reads pipeline.sid
  - Medium: viewer tile dropped on single-rung UNPUBLISHED — receiver
    falls back to the surviving rung, tile drops only when both end
  - Low: announce gating on the held rung; lookup cleanup; AGENTS notes
  - Owner-run: tile/badge visual pass + real send switch (needs mic/cam)
