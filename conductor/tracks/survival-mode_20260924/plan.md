# Plan: Survival Mode — First-Class Low-Bandwidth Toggle

Track: survival-mode_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Decision logic (TDD, node) [checkpoint: pending]

- [ ] Task: Write failing voice-suite tests — survival global override
  beats any per-tile pin and restores it when off; effectiveRung mapping
  (camera 160×120, screen low); publish-topology decision: single low
  sid when on, dual-rung when off, plus the live-switch transitions
  (unpublish native on enable, re-publish native on disable)
- [ ] Task: Implement SurvivalMode in @qord/voice (global flag +
  effectiveMode(key) + publishTopology()); VideoReceiver/VideoSender
  compose it; suite green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Sender/receiver wiring + UI [checkpoint: pending]

- [ ] Task: Wire the sender (publish single low sid when on; live
  UNPUBLISH native / re-PUBLISH with CONFIG + keyframe on toggle) and
  the receiver (effective mode → re-SUBSCRIBE on toggle); VoicePanel
  top-level toggle with tagline, survival badges, disabled per-tile
  pickers; localStorage persistence applied at session start
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate [checkpoint: pending]

- [ ] Task: Gate verification — acceptance criteria 1–4: unit suite,
  live two-party pass (viewer re-subscribes low, publisher PUBS drops to
  single sid and back, reload persistence), UI checks, full battery
  (selftest, dotnet, protocol, voice, `pnpm -r build`)
- [ ] Task: Phase Verification & Checkpoint — gate, stop for review
