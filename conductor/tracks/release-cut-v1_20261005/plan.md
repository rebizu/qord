# Plan: Release-Cut v1.0.0

Track: `release-cut-v1_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Depends on ALL eight batch tracks; lands LAST.

## Phase 1: Changelog catch-up

- [x] Task: Write the missing [0.9.0] CHANGELOG entry (fresh-install setup
  card, feature guide + BOTS guide, post-tag fixes) from track history +
  git log
- [x] Task: Draft the [1.0.0] entry covering the batch (notifications,
  history pagination, uploads, markdown, presence-if-kept, settings +
  switcher, editing, typing)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Container battery at HEAD (vs the packaged image) [checkpoint: e60b075]

- [x] Task: Build the image; run the full standing gate battery with a
  fresh data cycle per boot-consuming gate + the batch's new gates;
  Postgres/MySQL parity for uploads + message edits; served-client boot
  with zero console errors; herding rules (kill chrome process groups,
  provider containers without --rm, fresh DBs) [e60b075]
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) [e60b075]

## Phase 3: Docs re-audit + close [checkpoint: 5fa293a]

- [x] Task: README feature list + caps table (Upload:*), OPERATIONS.md env
  + retention, GUIDE.md tour sections with live-captured screenshots
  (extend tools/guide/tour.ts — nothing mocked), PROTOCOL.md whole-file
  audit vs the wire
- [x] Task: Owner fresh-eyes pass (self-host from README < 10 min), version
  bumps, tag v1.0.0 [5fa293a]
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) [5fa293a]

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
