# Plan: Inline QOV Clip Player in Chat

Track: inline-clips_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Shared player core (TDD, node) [checkpoint: 35a741c]

- [x] Task: Write failing node tests — `parseClipLinks` (absolute +
  same-origin paths, 8-char Crockford id grammar, non-clip paths
  rejected, multiples in order, dedup) and the clip-player controller
  (meta fetch states loading/playable/not-found, injected fake source,
  play/pause/seek/end-replay transitions)
- [x] Task: Implement `packages/clip-player` (@qord/clip-player,
  framework-free, injected fetch/source/elements); refactor
  tools/clips-player + npm run build:clips-player to consume it — /c
  page endpoints and behavior unchanged; suite green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Chat embed [checkpoint: 9a59181]

- [x] Task: Chat.svelte message list renders cards under the text line
  for parsed clip links; collapsed card shows public meta + play;
  click loads bytes, decodes frame 0, play/pause/seek inline; card
  errors stay on the card and never block message rendering; live and
  history replay paths verified
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate [checkpoint: gate-mark]

- [x] Task: Gate verification — acceptance criteria 1–4: node suites
  (scanner + controller), /c page regression against a live clip,
  live browser pass (post link as user A → card + playback as user B;
  deleted link → not-found card; fresh session replays the card),
  full battery (selftest, dotnet, protocol, `pnpm -r build`) +
  clips-player bundle rebuild
- [x] Task: Phase Verification & Checkpoint — gate, stop for review

Note: the live pass surfaced a latent clip-serving bug (relative clip
file paths 500'd under Results.File); fixed with absolute paths at
insert — see 9a59181.
## Phase: Review Fixes
- [x] Task: Apply review suggestions (23f0be9)
  - Medium: ClipCard double-click race — starting guard (live-tested)
  - Low: core ticker could paint out of order under slow decode —
    serialize via in-flight skip
  - Low: end-of-stream button label — onState sync
## Phase: Review Fixes
- [x] Task: Apply review suggestions (4a20c9c)
  - Medium: ClipCard double-click race — starting guard (live-tested)
  - Low: core ticker could paint out of order under slow decode —
    serialize via in-flight skip
  - Low: end-of-stream button label — onState sync
  - Housekeeping: ignore dev-default clips dir + clip-player test bundle
