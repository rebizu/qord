# Plan: M2 Video

Track: m2-video_20260921 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Protocol + server — REPORT merge, KEYFRAME tracking, token bucket [checkpoint: 385667e]

- [x] Task: Write failing xUnit tests for REPORT merge + relay
  - `REPORT sid=… loss=… rtt=… buf=…` (auth'd) accepted from subscribers; SFU
    keeps the latest report per (session, sid); relay to the publisher of that
    sid merges worst-loss/max-rtt/min-buf; relay rate-limited to 1/500 ms per
    sid; no-op when nobody subscribed-with-reports; pre-AUTH rejection.
- [x] Task: Implement REPORT store + merge to green (C#)
- [x] Task: Write failing xUnit tests for KEYFRAME announcement + KEYFRAMEREQ bucket
  - Publisher announces `KEYFRAME sid=… frame_id=…` → SFU records last
    keyframe frame_id per sid; `KEYFRAMEREQ sid=…` relays to the publisher at
    most 1/s per requesting session; further requests within the bucket are
    silently dropped; announcements relayed to current subscribers of that sid.
- [x] Task: Implement keyframe tracking + bucket to green (C#)
- [x] Task: Extend @qord/protocol + golden fixture (REPORT, KEYFRAMEREQ,
      KEYFRAME sid form) — TS tests green in the same commit
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Video sender — dual-rung simulcast (client) [checkpoint: 00461c8]

- [x] Task: Failing node tests for the simulcast frame router
  - `packages/voice` (video logic home): frame router feeds each captured
    video frame to both rung encoders; keyframe cadence (1 s) per rung;
    announcements emitted per keyframe; REPORT input → adaptation ladder
    (from @qord/qov qov-adaptation) adjusts rung-1 quality; DTX-style skip
    is NOT applied to video.
- [x] Task: Implement video capture + dual-rung sender (apps/web)
  - `video/sender.ts`: getUserMedia video → frame router → two QovEncoders
    (native scaled + 160×120) → two QovStreamSenders → envelopes; KEYFRAME
    announcements on control channel; consume merged REPORT → ladder.
- [x] Task: Camera toggle in the voice panel (camera off by default)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Video viewer — decode, rung picker, HUD [checkpoint: 00461c8]

- [x] Task: Failing node tests for rung picker + keyframe-gated rendering
  - Picker: loss < 5% → rung 1; loss ≥ 10% (hysteresis) → rung 2; render gate
    holds frames until a keyframe-announced frame_id arrives after subscribe.
- [x] Task: Implement video receive path (apps/web)
  - `video/receiver.ts`: per-sid QovStreamReceiver + streaming-decoder →
    canvas tiles; decode on the subscribed rung only; switch = UNSUBSCRIBE +
    SUBSCRIBE other rung + (bucketed) KEYFRAMEREQ.
- [x] Task: Quality HUD badge per tile (rung · kbps · loss) + machinery rows
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [x] Task: Apply review suggestions
  - High: VoiceSession.leave() tears down video (cameraOff + receiver stop)
  - Medium: CONFIG data capped at 8 KiB (server ERR) + atob guard (client)
  - Low: Room purges departed sessions' stored reports
  - Low: REPORT loss/buf clamped to 0..100 / 0..10000

## Phase 4: M2 gate verification

- [x] Task: 3-way video live check (browser automation; camera-permission
      fallback documented for owner if IAB denies cameras)
  - Status: GREEN. Browser publisher (IAB camera) → SFU → node wire gate
    decoded 60 live frames (CONFIG init, REPORT upstream); a second
    browser viewer rendered the stream on-canvas at ~700 kbps (54+
    frames painted, screenshot verified). Three defects found and fixed
    en route (commit edb14bc): headerBytes() stack overflow killed
    per-keyframe CONFIG/KEYFRAME; receiver dropped pre-CONFIG packets
    stalling reassembly; decoder lacked width/height for ImageData.
- [x] Task: Two-viewers-different-rungs + mid-GOP ≤1 s + keyframe-gated
      switching checks (automation + scripted client where needed)
  - Status: rung discovery (PUBLISHED/PUBS), subscription, packet delivery,
    CONFIG header relay, keyframe-gated rendering, mid-GOP join resync
    (viewer joins mid-GOP, renders from the next keyframe), and REPORT
    merge all verified (node wire gate + in-browser viewer + xUnit +
    node tests). Rung-picker hysteresis covered by node tests (M2 phase 2).
- [x] Task: Phase Verification & Checkpoint — M2 gate, stop for review
  - All suites green (selftest, voice/protocol node tests, 71 xUnit,
    in-process round-trip gate, live wire gate); verification report
    attached as git note; stop for owner review.

## Phase: Review Fixes (second pass — M2 review)
- [x] Task: Apply review suggestions 3992801
  - High: FormatException/OverflowException escaped the route-loop catch
    filter and aborted sessions on bad numeric values (confirmed live);
    filter extended + loopback regression test.
  - Medium: REPORT merge scoped per sid (dual-rung pollution fixed + test).
  - Medium: RungPicker wired into VideoReceiver — live hysteresis verified
    (15% loss -> rung 2, 0% -> rung 1), bucketed KEYFRAMEREQ on switch.
  - Medium: HUD re-snapshots at the 500 ms report cadence (live badge).
  - Live-found: viewer loss-sim fraction/percent mismatch + sim rate lost
    on rung-switch states + lifetime counters diluted adaptation — fixed;
    report counters are per-window now.
  - Low: dead code, ImageData typing, voice.test.cjs artifact gitignored,
    C# field ordering, M1-era setDeafen typo in the panel.
