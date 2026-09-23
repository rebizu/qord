# Plan: VOD Completion — Clip Share URLs + Live-Tail Replay

Track: vod-completion_20260923 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Clip store + HTTP surface (C#, TDD) [checkpoint: c18795b]

- [x] Task: Write failing xUnit tests — clip store: insert (8-char base32
  share id, UNIQUE + collision retry), find by id and by share id, list per
  recording, delete; `clips` table added to QordDb schema
- [x] Task: Write failing xUnit tests — clip endpoints: POST upload
  member-gated (non-member 403, bad token 403, unknown recording 404, over
  `Clip:MaxBytes` → 413, `duration_ms` required); GET bytes range-served by
  share id with NO session; GET listing member-gated; DELETE allowed to
  uploader / room admin / instance owner, 403 otherwise; `/c/{share_id}`
  serves the static player page
- [x] Task: Implement `SqliteClipStore` + clip endpoints + `CLIP` broadcast +
  `Clip:` config + Program wiring to green
  - Opaque flat files under `QORD_CLIPS`; minted/deleted CLIP relayed to the
    recording's room (RECORDING pattern); hourly sweeper extended with clip
    retention (`Clip:RetentionDays`, 0 = keep forever)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: @qord/protocol + golden fixture (dual contract, one commit) [checkpoint: 563fef5]

- [x] Task: Write failing node tests — `clip` server-event parsing
  (`CLIP clip= rec= state=minted|deleted`); framework-free clips HTTP
  helpers (upload/list/delete with injected fetch + store, oidc.ts pattern)
- [x] Task: Implement TS event + helpers; golden fixture `CLIP` entries —
  C# fixture pass in the SAME commit (drift gate)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Web — share page, panel clips, live overlay [checkpoint: 6e28717]

- [x] Task: Standalone public clip player page (`apps/web/public/clips/`) —
  bundled decoder asset, range fetch by share id, play + keyframe scrub,
  room/date/duration only (no identities); served at `/c/{share_id}`;
  build step ships it into webdist
- [x] Task: Recordings panel clips section — listing per recording,
  cut-and-upload flow (`clipByteRange` → POST with progress + error
  states), copy share link, permission-aware delete; `CLIP` event refresh
- [x] Task: Watch-live overlay — "Watch live" on `state=recording` rows;
  ~1 s length polling + `extendIndex()` + growing timeline;
  truncated-tail tolerance; `RECORDING state=stopped` → handoff to the
  finalized player
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate

- [x] Task: Gate verification — acceptance criteria 1–7 from spec.md:
  upload/cap/listing behavior, fresh-context share playback, delete kills
  the link, clip retention sweep, live-tail grow + handoff, envelope-only
  review check, full battery (selftest, dotnet, protocol suites,
  `pnpm -r build`) + live two-browser pass
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

## Phase: Review Fixes

- [x] Task: Apply review suggestions (ac57852)
