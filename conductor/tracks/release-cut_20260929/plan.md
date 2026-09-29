# Plan: Release-Cut v0.7.0 — Container Re-verification + Self-Host Refresh

Track: release-cut_20260929 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md). All
paths repo-relative. Verification track: the "tests" are the existing gate
harness; defects land as their own conventional commits with red/green
evidence.

## Phase 1: Image rebuild + container smoke [checkpoint: 0bc2b91]

- [x] Task: Clean-context `docker compose build` at HEAD, fresh `./data`,
      boot check (tokens once, healthcheck green), static parity (`/`,
      `/editor.html`, `/clips-player.js`, `/auth/oidc/complete.html`) +
      the federation surfaces (`/.well-known/qord.json`,
      `/join/<token>`, CORS headers)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Gate battery + moderation round trip vs container [checkpoint: ce6f746]

- [x] Task: Dev-tree gates at HEAD: `federation`, `moderation`,
      `mixed-record`, `mixed-browser`, `editor-handles`, bot envelope gate
- [x] Task: Container-targeted battery (localhost:8080): m4_record,
      sessions_live, vod mechanics, search/perms probes, m4_crash heal,
      clip persistence + a moderation round trip (ROLE_SET/KICK/BAN/MUTE/
      MSGDEL/BANLIST) and federation probes (manifest, /join, CORS)
- [x] Task: Triage + fix anything exposed (one conventional commit per
      fix); re-run to green — session-scoped session reads
      (9749a09: voice attribution + editor probes, mixed_browser
      red→green) and the same-name identity announce (ce6f746: claimed
      members never announced user= to the room, starving the roles/
      moderation UIs; xUnit red→green, 269/269, container probes green)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: README + CHECKLIST refresh [checkpoint: 8010b23]

- [x] Task: Compose env re-audit (Server__* additions; `docker compose
      config` validates); README self-host section reflects federation +
      moderation (8010b23 — Server__Name added, Description/Icon stay
      commented; feature inventory + naming env documented; CHANGELOG
      0.7.0 entry; AGENTS.md release notes)
- [x] Task: `deploy/CHECKLIST.md`: moderation pass (ROLE_SET, kick, mute,
      tombstone, slowmode, BANLIST) + federation pass (manifest, /join
      link, foreign join, switcher); keep <15 min total (8010b23 —
      moderation + link-sharing pass with the real UI labels; the
      switcher story stays in README, the single-box checklist covers
      the /join handoff)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Final battery + tag v0.7.0

- [ ] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      battery re-run green; `npm run selftest`, `dotnet test
      server/Qord.slnx`, `pnpm -r build` green
- [ ] Task: Cut annotated tag `v0.7.0` on the final green commit; push
      main + tag
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)
