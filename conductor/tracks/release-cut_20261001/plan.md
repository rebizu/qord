# Plan: Release-Cut v0.9.0

Track: release-cut_20261001 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Dev-tree battery at HEAD

- [x] Task: `pnpm -r build`, all package tests, `npm run selftest`,
      `dotnet test server/Qord.slnx` — all green at HEAD (35 TS suites,
      selftest GREEN, 380/380)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)
      (note attached to 448d11a)

## Phase 2: Image build + container battery

- [ ] Task: Rebuild the deploy image from HEAD (deploy/ compose path,
      fresh data volume) and boot it
- [ ] Task: New edit-share probe vs the container (mint → member
      /e/<share> replay → outsider 403 → unknown 404); bundle via
      esbuild, honor herding rules (fresh data, port discipline)
- [ ] Task: Full standing gate battery vs the container: reactions,
      moderation2, channels, federation, sessions, search, perms,
      m4_crash, cluster, mixed-record, mixed-browser, editor-handles
- [ ] Task: Served-client browser boot (headless Chrome → login →
      claimed session → chat view, zero console errors)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Provider parity

- [ ] Task: Parity suites on the standing Postgres + MySQL containers
      (QORD_TEST_PG / QORD_TEST_MY)
- [ ] Task: Provider gates on PG + MySQL with FRESH databases
      (reactions, moderation2, channels)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Docs re-audit

- [ ] Task: README feature/quickstart refresh (edit sharing, /e pages,
      EDL v4/v5, pan-monitor-only note)
- [ ] Task: deploy/CHECKLIST.md — v0.9.0 fresh-eyes owner checklist
      (incl. the listening pass + fresh-eyes editor pass as pre-tag
      items)
- [ ] Task: OPERATIONS.md + PROTOCOL.md re-audit (edits HTTP surface
      line; confirm golden transcript untouched)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Owner pass + tag

- [ ] Task: BLOCKING owner checkpoint: gain/pan listening pass on a
      real export + fresh-eyes editor pass (hover-scrub, snap, /e
      links) + bless editor-qol's pending checkpoints
- [ ] Task: Tag v0.9.0 on the final commit with the shipped-tracks note
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)
