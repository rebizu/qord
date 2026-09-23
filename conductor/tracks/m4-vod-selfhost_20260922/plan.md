# Plan: M4 Self-host + VOD — Recording, Replay, Clips, Self-host Kit

Track: `m4-vod-selfhost_20260922` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Depends on
`m2-video_20260921`, `users-invites_20260922`, `m3-screenshare-native_20260921`.

## Phase 1: Recording core — reassembler, store, RECORD verbs (C#) [checkpoint: cd69e4c]

- [x] Task: Write failing xUnit tests — QOVP envelope reassembler (fragment
  → chunk assembly, in-order delivery, END synthesis, no payload parsing);
  RecordingStore file layout (CONFIG header + chunks + END, streaming
  appends) + `recordings` table + caps (MaxConcurrent → ERR, MaxFileBytes →
  finalize mid-write); loopback wire tests: RECORD_START/RECORD_STOP
  admin-gated (member → ERR, no abort), RECORDING broadcasts, RECORDINGS
  room listing, auto-finalize on unpublish/disconnect (9c6782b)
- [x] Task: Implement reassembler + RecordingStore (`QORD_RECORDINGS`, sqlite
  migration) + `RECORD_START`/`RECORD_STOP`/`RECORDINGS` verbs + `RECORDING`
  broadcasts + caps to green (cd69e4c)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Protocol — @qord/protocol + golden fixture (dual contract) [checkpoint: 08ec4bb]

- [x] Task: Extend @qord/protocol — RECORD_START/RECORD_STOP/RECORDINGS
  builders, RECORDING event parser; update
  `tools/golden/control-transcript.json`; node tests green with the C#
  golden suite **in the same commit** (08ec4bb)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: HTTP serving + retention (C#) [checkpoint: 7a2667c]

- [x] Task: Write failing xUnit tests — `GET /recordings/{id}?token=` (valid
  member session → 200/partial, non-member → 403, bad token → 403, unknown
  id → 404), `Range: bytes=a-b` → 206 + correct bytes, retention sweeper
  (expired → file+row gone, active untouched, cap-edge cases) (26cd454)
- [x] Task: Implement range endpoint + background retention sweeper to green (7a2667c)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Client — recordings panel, scrub player, clip cutter [checkpoint: 054343a]

- [x] Task: Failing node tests — framework-free pieces: range
  `StreamDataSource` (injected fetch; getSize via content-length,
  read/isAvailable/isComplete), recordings-list parsing, clip range math
  (keyframe-aligned start, header + chunk range + END assembly) (87d3a90)
- [x] Task: Recordings panel + player pane (QovStreamingDecoder over the
  range source, keyframe-scrub timeline, RECORDING badge) + clip download;
  empty states when no recordings (91c82da, 054343a)
- [x] Task: Live check — record a real screen share, replay with scrub, cut
  and re-decode a clip (two-browser pass). Deviation: the publisher side is
  the scripted node encoder (tools/gate/m4_record.ts, 19/19 GREEN) instead
  of a second browser; the browser pass drives claim -> panel listing ->
  replay canvas -> scrub -> clip download (054343a)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Self-host kit + M4 gate [checkpoint: e9a1b10]

- [x] Task: `deploy/` — Dockerfile (self-contained publish) +
  docker-compose.yml (db/recordings volumes, env passthrough incl.
  `Auth__Oidc__*`, healthcheck) + Caddy TLS variant + README self-host
  section (caps table, <10-min fresh-eyes run)
- [x] Task: Gate verification — spec criteria 1–6: end-to-end
  recorded-stream scrubbing (real TS-encoded QOV-S stream → SFU recording →
  TS decoder asserts frames/duration/mid-file seek), gating matrix,
  caps/retention, browser clip, compose-up gate, full battery green.
  1 = m4_record gate 19/19 (twice: dev host + containerized stack);
  2 = RecordingLoopbackTests gating matrix + 403s in gate; 3 = cap/retention
  unit tests; 4 = gate clip re-decode + browser cut (83,787 bytes); 5 =
  compose up --build healthy, gate GREEN against the container, volume
  persistence verified; 6 = battery green (build 0, selftest GREEN, dotnet
  152/152, protocol 102 checks)
- [x] Task: Phase Verification & Checkpoint — M4 gate, stop for review

## Phase: Review Fixes

- [x] Task: Apply review suggestions (92d3704)
- [x] Task: Startup self-heal for orphaned recordings — the review's
  deferred finding, applied 09a4d9f: RecoverOrphans finalizes
  state='recording' rows at boot (END chunk when the file survived, real
  size, live set skipped); crash-proven with tools/gate/m4_crash.ts
  (SIGKILL mid-recording → restart → 60 frames still decode)
