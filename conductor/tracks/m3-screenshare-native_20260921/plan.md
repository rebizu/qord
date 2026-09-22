# Plan: M3 Screen Share + Native Shell

Track: m3-screenshare-native_20260921 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Protocol + server — `kind` on publications, VIEWERS count [checkpoint: 73fa6c1]

- [x] Task: Write failing xUnit tests — `PUBLISH kind=screen` accepted and
  stored; PUBLISHED/PUBS carry `kind` (camera stays kind-less);
  `VIEWERS sid= count=` relayed to the publisher on subscribe/unsubscribe
  (f03900e)
- [x] Task: Implement kind on Publication + VIEWERS relay to green (C#)
  (95b1eb4)
- [x] Task: Extend @qord/protocol + golden fixture (`kind=` builders/parsers,
  `VIEWERS` event) — TS tests green in the same commit (73fa6c1)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Screen sender — text preset + share flow (web) [checkpoint: 69adf60]

- [x] Task: Failing node tests (packages/voice) — screen rung spec factory:
  rung 1 = capture resolution capped 1920×1080, rung 2 = 50% linear scale,
  quality 80, fps cap 10 (be7f9c3 red, d49391e green)
- [x] Task: Implement ScreenSender (apps/web) — getDisplayMedia capture, text
  preset via SimulcastRouter, CONFIG/KEYFRAME per rung, `kind=screen` publishes
  (92c50c7)
- [x] Task: Share flow in VoiceSession + VoicePanel — share/stop-sharing
  control (sharer-only), camera independent (a7d678f)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Viewer — screen tiles, viewer count, wire gate [checkpoint: 848dfd6]

- [x] Task: Failing wire test — tools/gate/m3_screen.ts: synthetic text
  pattern through the screen preset; rung-2 decoded frames readable (MAE on
  the text region) under 300 kbps loss sim; VIEWERS relay observed
  (c210266)
- [x] Task: Implement kind-aware screen tile (style + 👁 count) + VoiceSession
  VIEWERS handling to green (3c65da0)
- [x] Task: Camera + screen simultaneously — both tiles render for a viewer
  (live check) (green; canvas sizing fixes f4eda02, 848dfd6)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Electron shell (apps/native) + M3 gate [checkpoint: e8a197b]

- [x] Task: Scaffold apps/native (@qord/native) — main process loading
  apps/web dist (dev URL override), per-OS menu (e39115b)
- [x] Task: Display capture plumbing — setDisplayMediaRequestHandler +
  desktopCapturer picker (per-OS code paths) (0be133f)
- [x] Task: Global PTT hotkey (globalShortcut → IPC → renderer PTT hold) +
  tray (join/quit) + preload bridge (dfb7c80)
- [x] Task: Linux gate verification — shell opens web build, getDisplayMedia
  captures, PTT hotkey holds PTT, tray present (xvfb where needed);
  Win/macOS manual checklist documented
- [x] Task: Phase Verification & Checkpoint — M3 gate, stop for review

## Phase: Review Fixes
- [x] Task: Apply review suggestions (79b0f68)
