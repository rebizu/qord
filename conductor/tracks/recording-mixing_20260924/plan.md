# Plan: Recording Mixing — Room Sessions, Synced Multi-Track Playback

Track: recording-mixing_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Store — sessions table, session_id, recovery (C#, TDD) [checkpoint: f803f42]

- [x] Task: Write failing xUnit tests — recording_sessions row lifecycle
  (create/stop/list), recordings gain session_id (migrate-in-place for
  pre-session DBs), session listing with per-session recording counts,
  RecoverOrphans finalizes orphaned session rows alongside their tracks
- [x] Task: Implement schema + store methods + RecordingRow/RecordingManager
  session attribution (Start/Stop/HandleUnpublish carry session ids;
  caps unchanged per track) to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs, auto-attach, protocol (dual contract, one commit) [checkpoint: 5e30a64]

- [x] Task: Write failing xUnit loopback tests — SESSION_START/STOP
  admin-gated (member → ERR, never an abort), SESSION_STARTED/STOPPED
  replies + SESSION broadcasts, SESSIONS listing member-visible,
  auto-attach: session start records the live PUBS snapshot and a
  mid-session PUBLISH joins the session, disconnect finalizes but stays
  in the session, RECORD_START on an already-recorded sid → ERR
  "already recording", recorded=N honest under MaxConcurrent
- [x] Task: Implement SfuVerbs/SfuLines/WebSocketSession (verbs, gates,
  PUBLISH-path attach) + @qord/protocol parse + RecordingListCollector
  sess= + golden fixture — TS tests green in the SAME commit (drift gate)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — session UI + synced player [checkpoint: a1f7e34]

- [x] Task: Recordings panel: sessions grouped (SESSION collector),
  admin-only record/stop session buttons, standalone vs session rows
- [x] Task: Player session mode: per-track fetch via existing HTTP
  endpoint, timeline origin = earliest track start, N QovStreamingDecoders,
  audio summed via WebAudio (per-track gain), video tiles per track,
  scrub seeks all, live-tail on in-progress sessions
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate [checkpoint: gate-mark]

- [x] Task: Gate verification — acceptance criteria 1–4 from spec.md:
  store round-trips + orphan recovery, loopback gating/attach/caps
  matrix + golden dual contract, session playback syncs and mixes,
  full battery (selftest, dotnet, protocol, `pnpm -r build`) + live
  pass (tools/gate: two scripted publishers + one mid-session joiner,
  owner SESSION_START/STOP, three tracks in one session, browser
  playback synced)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review
## Phase: Review Fixes
- [x] Task: Apply review suggestions (246f16c)
  - Medium: live sessions could not play (duration ~0) — wall-clock
    estimate + ticker growth until SESSION_STOP
  - Low: per-tick redundant frame decodes — lastPainted cursor
  - Recorded not applied: swept-track sessions can show recordings=0
    (cosmetic); audio plan not rebuilt mid-playback (reopen to pick up
    tracks landed after play started)
