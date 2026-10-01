# Plan: Release-Cut v0.8.0 — Container Re-verification + Self-Host Refresh

Track: release-cut_20260930 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md). All
paths repo-relative. Verification track: the "tests" are the existing gate
harness; defects land as their own conventional commits with red/green
evidence. Ordered after `clustering_20260930`.

## Phase 1: Image rebuild + container re-up + boot check [checkpoint: de71f65]

- [x] Task: Clean-context `docker compose build` at HEAD; rebuild + re-up
      the running `deploy-qord-1` (fresh `./data` for battery cycles);
      boot check (tokens printed once, healthcheck green); static parity
      (`/`, `/editor.html`, `/clips-player.js`, `/auth/oidc/complete.html`)
      + federation surfaces (`/.well-known/qord.json`, `/join/<token>`,
      CORS headers); NEW: the served web client BOOTS in a real headless
      Chrome — login screen renders, claimed session reaches the chat
      view with zero console errors (the gate the dead-boot client
      slipped past) [de71f65]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Full gate battery + storage parity + triage

- [ ] Task: Dev-tree gates at HEAD for everything since v0.7.0:
      `channels`, `reactions`, `moderation2`, `cluster`; standing set:
      `federation`, `moderation`, `mixed-record`, `mixed-browser`,
      `editor-handles`, `m4_record` (vod_live), `sessions_live`,
      `m4_crash` heal, bot envelope gate; search/perms probe pair
- [ ] Task: Storage parity: `dotnet test` with `QORD_TEST_PG` +
      `QORD_TEST_MY` (all suites incl. cluster contract + provider
      parity batteries); at least one passthrough-capable gate
      (`channels` or `moderation2`) against a container Postgres or
      MySQL with a fresh database
- [ ] Task: Triage + fix anything exposed (one conventional commit per
      fix with red/green evidence); re-run to green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Full doc re-audit

- [ ] Task: Compose env re-audit vs every `GetValue`/`GetSection`/env
      read at HEAD (clustering: `QORD_NODE_ID`/`QORD_PUBLIC_URL` —
      deliberately NOT in the single-node compose; `QORD_IMPORT_DB`
      passthrough; recording/clip/oidc/server vars unchanged);
      `docker compose config` validates
- [ ] Task: README self-host section reflects channels admin, reactions,
      entry policy, clustering (pointer to the cluster compose +
      OPERATIONS section); CHANGELOG 0.8.0 entry; AGENTS.md release
      notes
- [ ] Task: `deploy/CHECKLIST.md` re-timed end to end with the
      clustering pass (steps 26–30) and channel-admin/reaction
      additions — still under 15 minutes total
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Final battery + tag v0.8.0

- [ ] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      battery re-run green; `npm run selftest`, `dotnet test
      server/Qord.slnx`, `pnpm -r build` green
- [ ] Task: Cut annotated tag `v0.8.0` on the final green commit; push
      main + tag
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Battery evidence log

(filled per cycle during Phase 2/4 — gate, cycle, result, commit)
