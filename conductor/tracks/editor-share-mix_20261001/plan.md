# Plan: Edit sharing + per-segment audio mixing

Track: editor-share-mix_20261001 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Share backend (TDD, xUnit-first) [checkpoint: cd14bae]

- [x] Task: Write failing xUnit tests: share-column migration (fresh DB +
      pre-share DB opens in place), POST /edits/{id}/share mint
      idempotency + gate matrix (owner, account admin, non-owner member
      403, missing params 400-first), GET /edits/share/{share}
      404/403/200 payload shape (room/name/edl, no identities) `cd14bae`
- [x] Task: Implement: edits share column (SQLite schema blob + user_version
      guard; PG/MySQL reconcile DDL + schema_migrations), Crockford
      mint-retry on the edits store, both endpoints; tests green `cd14bae`
- [x] Task: Composition + live check: BOTH compositions (SfuHost +
      Program.cs) serve the new endpoints; live boot, curl mint →
      resolve as member and non-member; commit `cd14bae`
      (SfuApp.Build is the single MapEdits call site — Program.cs
      composes through StorageFamilies.Compose → Build; live boot probe
      green: 13 checks incl. idempotent mint, identity-free resolve,
      bogus-token 403, delete-kills-share)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `cd14bae`
      (note attached: 380/380 battery, parity 7/7 × 2 on live containers,
      live-boot probe 13/13; owner-confirmed 2026-10-01)

## Phase 2: /e/<share> player page + editor share button [checkpoint: 8529492]

- [x] Task: Write failing node tests (@qord/protocol, injected
      fetch/store — fetchAuthMethods precedent): parseEditShareLink,
      EditShareClient resolve collector (payload → EDL + room; 403/404
      surfaces) `fecb223` (17 checks; protocol suite 12/12 GREEN)
- [x] Task: Implement tools/editor/edit-share: /e/<share> shell +
      /edit-share.js iife at dist root (npm script beside
      build:clips-player), playback via EditPlaybackClock/Director +
      HttpRangeDataSource (session token for recording sources), 404
      state; editor page "share" button (mint → copyable link); tests
      green `8529492` (overlays/meters grew optional state so the share
      page rides the ONE draw path; /e route serves the shell)
- [x] Task: CDP live pass: mint as owner → open /e link in a fresh member
      context (frames advance, playback wired) → non-member context sees
      the 403 surface → unknown share sees 404; screenshots reviewed
      before presenting; full battery; commit `8529492`
      (browser pass: mint idempotent across processes, frames painted —
      14399/14400 sampled pixels, clock end-stops; outsider/anonymous/
      gone gates + server 404 for bad grammar; battery: 28 TS suites +
      selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `8529492`
      (note attached: battery 28 TS suites + 380/380; live browser pass
      green incl. frame-paint pixel sample; owner-confirmed 2026-10-01)

## Phase 3: EDL v4 gain/pan core (TDD, node-first) [checkpoint: 7c97e48]

- [x] Task: Write failing tests (@qord/editor): v4 validation (gain 0–2
      default 1, pan −1–1 default 0, 0 = mute legal), v2/v3 EDLs
      validate untouched, EDL version additive bump, segmentAudioParams
      derivation incl. fade composition (multiplicative) `7c97e48`
      (19 checks; red = missing export; compat pinned without a version
      constant — house style, documented optionals)
- [x] Task: Implement validation + segmentAudioParams in @qord/editor
      (framework-free); tests green; commit `7c97e48`
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `7c97e48`
      (node-only phase: 8/8 editor suites + tsc clean are the battery;
      browser wiring verified in Phase 4's pass)

## Phase 4: Preview + export mixing (browser wiring) [checkpoint: 4da0e28]

- [x] Task: Preview graph: per-segment GainNode → StereoPannerNode in the
      existing WebAudio mix (pre-decoded buffer path) reading
      segmentAudioParams; panel gain/pan controls on the selected
      segment; undo/redo covers both `4da0e28`
      (chain = static mirror of segmentAudioParams: envelope=fade half,
      nodes=base half; chain getter + director.active (red-tested);
      inspector gain/pan — and the fade inputs finally exist in the
      shell; undo reverts v4 fields)
- [x] Task: Export mixdown: OfflineAudioContext mirrors the graph via
      segmentAudioParams; export spot check (RMS scales with gain,
      channel balance follows pan) in the existing export-test style
      `4da0e28` (DEVIATION: mixdown is scalar mono — pan is
      preview-only in v1, stereo export documented as follow-up; RMS
      spot check ran live: 0.25-gain export measured 0.24998× unity;
      buildExport/runExport split + exportBytes hook)
- [x] Task: CDP audio-param + visual pass with screenshots (owner-run
      listening pass flagged); full battery (`pnpm -r build`, all
      package tests, `npm run selftest`, `dotnet test`); AGENTS.md +
      README notes; commit `4da0e28`
      (browser pass on a real QOA audio recording: chain gain 0.25 and
      pan 0.5 read live; battery 29/29 TS suites + selftest + 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) `4da0e28`
      (note attached: battery 29 TS suites + selftest + 380/380; live
      pass chain reads + export RMS 0.24998; pan monitor-only deviation
      owner-accepted 2026-10-01 — TRACK COMPLETE)

## Phase: Review Fixes
- [x] Task: Apply review suggestions `4d7d727` (audio node lifecycle
      leaks — dispose drops the chain, seek drops the envelope;
      duplicate import merged; battery re-green)
