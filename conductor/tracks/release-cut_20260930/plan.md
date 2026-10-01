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

## Phase 2: Full gate battery + storage parity + triage [checkpoint: f4c8b9c]

- [x] Task: Dev-tree gates at HEAD for everything since v0.7.0:
      `channels`, `reactions`, `moderation2`, `cluster`; standing set:
      `federation`, `moderation`, `mixed-record`, `mixed-browser`,
      `editor-handles`, `m4_record` (vod_live), `sessions_live`,
      `m4_crash` heal, bot envelope gate; search/perms probe pair
      [f4c8b9c]
- [x] Task: Storage parity: `dotnet test` with `QORD_TEST_PG` +
      `QORD_TEST_MY` (all suites incl. cluster contract + provider
      parity batteries); at least one passthrough-capable gate
      (`channels` or `moderation2`) against a container Postgres or
      MySQL with a fresh database [f4c8b9c]
- [x] Task: Triage + fix anything exposed (one conventional commit per
      fix with red/green evidence); re-run to green — FOUR fixes: empty
      QORD_IMPORT_DB crash-looped stock compose boots (de71f65);
      vc:* voice rooms refused at JOIN — voice dead on fresh deployments
      since channel-lifecycle (89380db); mixed-browser minted voice
      invites via INVITE_MINT (ca8d047 — TOKEN is the product path);
      relative QORD_RECORDINGS 500'd every recording fetch (f4c8b9c —
      Results.File CWD trap, clip precedent)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Full doc re-audit [checkpoint: ce002bc]

- [x] Task: Compose env re-audit vs every `GetValue`/`GetSection`/env
      read at HEAD (clustering: `QORD_NODE_ID`/`QORD_PUBLIC_URL` —
      deliberately NOT in the single-node compose; `QORD_IMPORT_DB`
      passthrough; recording/clip/oidc/server vars unchanged);
      `docker compose config` validates — audit found QORD_CLIPS
      MISSING from the single-node compose (clips landed in ephemeral
      /app/clips, lost on recreate); added, config valid, container
      re-upped healthy
- [x] Task: README self-host section reflects channels admin, reactions,
      entry policy, clustering (pointer to the cluster compose +
      OPERATIONS section); CHANGELOG 0.8.0 entry; AGENTS.md release
      notes [ce002bc]
- [x] Task: `deploy/CHECKLIST.md` re-timed end to end with the
      clustering pass and channel-admin/reaction additions — still under
      15 minutes total (reaction pass added as step 25; join-link 26;
      clustering pass renumbered 27–31)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Final battery + tag v0.8.0 [checkpoint: b2def06]

- [x] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      battery re-run green; `npm run selftest`, `dotnet test
      server/Qord.slnx`, `pnpm -r build` green — image rebuilt at final
      HEAD, container healthy, browser boot GREEN (login → claimed chat
      view, zero console errors); selftest GREEN, pnpm -r build 0 errors,
      protocol 11x GREEN, dotnet 377/377 default AND parity; sessions/
      cluster/channels gates re-run GREEN at the tag candidate
- [x] Task: Cut annotated tag `v0.8.0` on the final green commit; push
      main + tag [b2def06]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Battery evidence log

| Gate | Cycle | Result |
|---|---|---|
| channels | fresh | CHANNELS GATE GREEN (+ rerun on Postgres passthrough, fresh db) |
| reactions | fresh | REACTIONS GATE GREEN |
| moderation2 | fresh | MODERATION2 GATE GREEN |
| cluster | fresh | CLUSTER GATE GREEN (17 checks, two real SFUs + docker postgres) |
| federation | fresh | FEDERATION GATE GREEN |
| moderation | fresh | MODERATION GATE GREEN |
| editor-handles | fresh (QORD_WS + boot) | EDITOR HANDLES GATE GREEN |
| mixed-browser | fresh (QORD_WS + boot) | MIXED BROWSER GATE GREEN (after the vc/TOKEN fixes) |
| sessions | fresh (Recording__MaxConcurrent=3) | SESSIONS GATE GREEN (18 checks) |
| m4_crash | crash → SIGKILL → restart | CRASH-RECOVERY VERIFY GREEN (self-heal, END chunk, 60 frames) |
| search | fresh | exit 0 (round trip) |
| perms | fresh | DONE (promotion round trip) |
| bot envelope | fresh | BOT GATE GREEN (39 envelopes, role=bot) |
| provider parity | QORD_TEST_PG + QORD_TEST_MY | 377/377 |
| container | deploy image at HEAD | boot check + static parity + browser boot (Phase 1) |
