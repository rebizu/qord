# Plan: Release-Cut v0.5.0 — Container Re-verification + Self-Host Refresh

Track: release-cut_20260925 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

Verification track: the "tests" are mostly the existing gate harness — new
checks are written before the behavior they verify (red → green) wherever a
gap is found.

## Phase 1: Image rebuild + container smoke [checkpoint: phase1]

- [x] Task: Build the image at HEAD from a clean context
      (`cd deploy && docker compose build`), start it with a fresh
      `./data`, and verify boot: bootstrap + invite tokens printed once in
      `docker compose logs qord`, healthcheck green, `/auth/methods` answers
- [x] Task: Static-surface spot checks inside the image: `/` (web client),
      `/clips-player.js`, `/auth/oidc/complete.html`, editor bundles at
      dist root, `/c/<share>` page — compare against what the dev tree
      serves; record any missing asset as a defect for Phase 2
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 1):
  - previous image (2026-09-23) replaced: deploy-qord rebuilt at HEAD
    (binary dated build day; stale container torn down, old data moved to
    deploy/data.pre-v05.bak, NOT deleted).
  - fresh ./data boot: healthy in <10s; logs print room invite tok_… and
    one-shot bootstrap boot_… exactly once; /auth/methods 200.
  - post-M4 code proof: WS probe (JOIN -> AUTH ses_ -> AUTH tok_ attach ->
    BOT_MINT) returned BOT — bot-api verbs compiled in (single-file
    compression makes binary grep unreliable; M4-era RECORD_START greps 0
    on a known-good binary).
  - static parity: image webdist == dev dist (assets/, auth/oidc/
    complete.html, clips/player.html, clips-player.js, editor.html,
    editor.js, index.html). HTTP: / 200, /auth/oidc/complete.html 200,
    /clips-player.js 200, /editor.js 200, /editor.html 200.
  - dynamic routes: /edits POST+GET live (owner attribution name#discrim);
    /edit/1 serves editor shell 200; unknown edit/share ids 404 by design.
-->


## Phase 2: Gate battery vs container

- [ ] Task: Run the gate battery against the containerized server
      (localhost:8080), each tool exiting 0: `tools/gate/m4_record.ts`,
      `tools/gate/vod_live.ts`, `tools/gate/search_live.ts`,
      `tools/gate/perms_live.ts`, `tools/gate/sessions_live.ts`
      (with `Recording__MaxConcurrent>=3` env on the container),
      `tools/gate/m4_crash.ts` (SIGKILL → container restart →
      RecoverOrphans heal), bot envelope gate
      (`tools/bots/example.ts --gate`)
- [ ] Task: Triage + fix anything the battery exposes — each fix is its own
      conventional commit with the failing gate as red/green evidence
      (wire changes, if any, golden fixture both sides in one commit);
      re-run the failed gate to green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: deploy/ + README refresh + owner checklist

- [ ] Task: `deploy/docker-compose.yml`: add `Clip__MaxBytes` /
      `Clip__RetentionDays` env knobs with current defaults; verify no
      other server knob (grep `GetValue`/`GetSection`) is missing from the
      documented surface
- [ ] Task: README self-host section: document the post-M4 surface (clips +
      `/c` shares, bots, recording sessions, editor, watch-together,
      search), fix stale copy, verify the printed-token instructions still
      match container behavior
- [ ] Task: Write `deploy/CHECKLIST.md`: numbered owner-run fresh-eyes pass
      from clean `./data` (tokens → 2-window chat → voice → video →
      record → replay/scrub → clip → `/c` share → editor → export → bot
      mint), each step command + expected outcome, <10 min target
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + tag v0.5.0

- [ ] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      full gate battery re-run green; plus `npm run selftest`,
      `dotnet test server/Qord.slnx`, `pnpm -r build` all green
- [ ] Task: Cut annotated tag `v0.5.0` on the final green commit
      (no code changes in the tagging step)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)
