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


## Phase 2: Gate battery vs container [checkpoint: phase2]

- [x] Task: Run the gate battery against the containerized server
      (localhost:8080), each tool exiting 0: `tools/gate/m4_record.ts`,
      `tools/gate/vod_live.ts`, `tools/gate/search_live.ts`,
      `tools/gate/perms_live.ts`, `tools/gate/sessions_live.ts`
      (with `Recording__MaxConcurrent>=3` env on the container),
      `tools/gate/m4_crash.ts` (SIGKILL → container restart →
      RecoverOrphans heal), bot envelope gate
      (`tools/bots/example.ts --gate`)
- [x] Task: Triage + fix anything the battery exposes — each fix is its own
      conventional commit with the failing gate as red/green evidence
      (wire changes, if any, golden fixture both sides in one commit);
      re-run the failed gate to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 2): every gate fresh-data against the
  container, RECORDING_MAX_CONCURRENT=3:
  - m4_record: 19/19 checks, M4 GATE GREEN
  - sessions_live: 19/19, SESSIONS GATE GREEN (3 tracks, mid-session
    auto-attach, all decodable)
  - vod_live: live-tail growth observed; publisher SIGKILL → RECORDING
    auto-finalized (END chunk FF 00×9 verified on served bytes)
  - search: scripted probe — hits in both rooms, per-room isolation
    (general zebra count=0), SEARCH_PROBE_OK
  - bot gate: BOT GATE GREEN (39 envelopes bot→SFU→subscriber) AFTER the
    handshake fix below
  - perms_live with scripted owner companion: gate → "ERR not allowed
    here" → promote → OK
  - m4_crash: container SIGKILL mid-recording → restart → RecoverOrphans →
    CRASH-RECOVERY VERIFY GREEN (60 frames decode)
  Driver-side notes (no product defect): sessions_live defaults to port
  8093 — needs QORD_WS=ws://127.0.0.1:8080/ws; search_live is a mint
  helper for a browser pass (SEARCH exercised by probe); perms/vod are
  browser-paired drivers (owner side scripted here).
  FIX 1 (product): SfuConnection handshake consumed room broadcasts relayed
  mid-handshake — a live publisher's PUBLISHED line satisfied the AUTH
  wait ("AUTH refused: published"). TDD: connection.test.ts red → green;
  protocol suite + selftest + dotnet 230/230 + pnpm -r build green.
  Commit e2056f0.
  FIX 2 (build): packages/editor test/export.test.ts accessed .id on the
  EditSourceRef union without narrowing — pnpm -r build RED at HEAD.
  Commit 865add1.
-->


## Phase 3: deploy/ + README refresh + owner checklist [checkpoint: phase3]

- [x] Task: `deploy/docker-compose.yml`: add `Clip__MaxBytes` /
      `Clip__RetentionDays` env knobs with current defaults; verify no
      other server knob (grep `GetValue`/`GetSection`) is missing from the
      documented surface
- [x] Task: README self-host section: document the post-M4 surface (clips +
      `/c` shares, bots, recording sessions, editor, watch-together,
      search), fix stale copy, verify the printed-token instructions still
      match container behavior
- [x] Task: Write `deploy/CHECKLIST.md`: numbered owner-run fresh-eyes pass
      from clean `./data` (tokens → 2-window chat → voice → video →
      record → replay/scrub → clip → `/c` share → editor → export → bot
      mint), each step command + expected outcome, <10 min target
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 3):
  - knob sweep: server config surface is Recording:*, Clip:*, Auth:Oidc:* —
    compose now carries all three groups (Clip__MaxBytes 67108864 /
    Clip__RetentionDays 0 defaults match Program.cs); docker compose config
    validates.
  - README: "what's inside" paragraph lists the post-M4 surface; caps table
    gains CLIP_MAX_BYTES / CLIP_RETENTION_DAYS; invite/bootstrap token
    instructions match observed container logs.
  - CHECKLIST.md: 17 numbered steps, command + expected outcome each,
    claim-boot-first ordering (bootstrap claim = owner + standing
    membership, verified live in the Phase 1 probe); bots step is HTTP
    (no bots UI exists — verified against apps/web).
  Commit ef6621d.
-->


## Phase 4: Gate + tag v0.5.0 [checkpoint: phase4]

- [x] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      full gate battery re-run green; plus `npm run selftest`,
      `dotnet test server/Qord.slnx`, `pnpm -r build` all green
- [x] Task: Cut annotated tag `v0.5.0` on the final green commit
      (no code changes in the tagging step)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

<!-- checkpoint evidence (Phase 4):
  - image REBUILT at HEAD (includes e2056f0 handshake fix + 865add1 editor
    fix) so the tagged artifact is the verified artifact.
  - final battery (/tmp/final_battery.sh, fresh data per gate, exit 0 all):
    m4_record M4 GATE GREEN · sessions_live SESSIONS GATE GREEN · vod_live
    kill-finalize END=true · search probe OK · bot gate 39 envelopes GREEN ·
    perms OK/ERR/OK enforcement matrix · m4_crash CRASH-RECOVERY VERIFY
    GREEN. ***** FINAL BATTERY GREEN *****
  - local suites: selftest GREEN · pnpm -r build 0 errors · dotnet 230/230.
  - annotated tag v0.5.0 cut on the final commit (tree == battery-verified
    tree).
-->

