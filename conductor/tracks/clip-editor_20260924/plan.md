# Plan: Clip Editor — Timeline, EDL, Multi-Track Playback (v0.4 Stage A)

Track: clip-editor_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Recordable audio (enabling slice, TDD) [checkpoint: 47ed8ef]

- [x] Task: Write failing xUnit loopback tests — an audio publisher that
  announces `CONFIG sid= data=<audio header>` can be recorded (RECORD_START
  succeeds, session recording starts a track for the audio sid, chunks land
  in the file); a headerless audio sid is still refused (behavior pinned)
- [x] Task: Audio sender announces CONFIG at publish (apps/web voice sender:
  header from the audio-parameterized QovEncoder); verify the C# CONFIG
  handler and recorder treat audio sids like any sid
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: EDL API + editor core (C# + TS, TDD) [checkpoint: b5d769b]

- [x] Task: Write failing tests — xUnit: POST/GET/PUT/DELETE /edits
  (membership-gated create/list/read; owner-or-admin save/delete; EDL size
  cap; malformed JSON refused; unknown 404); node tests (@qord/editor):
  EDL validation (lanes/segments structural rules, from<to, bounds) and
  timeline math (segmentsAt, ordering, trim normalization)
- [x] Task: Implement edits table + store/manager + MapEdits HTTP
  (metadata only, envelope-only) + @qord/editor core package; no wire
  verbs, golden fixture untouched
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Playback engine + editor page + gate [checkpoint: a6235fc]

- [x] Task: EditPlayback core (injectable source/decoder factories,
  ClipPlayerController seam): timeline clock, per-segment decoder
  lifecycle, video composite (top lane full-frame, lower PiP), audio mix
  (WebCodecs Opus + QoaDecoder branch, per-lane gain) — node-testable
  math, browser glue behind seams
- [x] Task: Editor page (/edit/{id}, static shell + @qord/editor bundle,
  clips-player asset precedent) + recordings panel edit/new-edit actions;
  source picker (sessions/recordings/clips)
- [x] Task: Gate verification — acceptance criteria: audio recording
  loopback, EDL API suite, editor-core suite, live two-lane playback
  (node video publisher + bot audio → owner records session → editor
  plays lanes in sync), full battery (selftest, dotnet, protocol,
  `pnpm -r build`); owner-run visual pass for PiP/trim handles
- [x] Task: Phase Verification & Checkpoint — gate, stop for review
