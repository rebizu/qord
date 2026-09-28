# Plan: Release-Cut v0.6.0 — Container Re-verification + Self-Host Refresh

Track: release-cut_20260928 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

Verification track: the "tests" are the existing gate harness — any defect
the battery exposes lands as its own conventional commit with the failing
gate as red/green evidence.

## Phase 1: Image rebuild + container smoke [checkpoint: 84014b9-p1]

- [x] Task: Build the image at HEAD from a clean context
      (`cd deploy && docker compose build`), start with fresh `./data`,
      verify boot (tokens printed once, healthcheck green), and spot-check
      static parity: `/`, `/editor.html`, `/editor.js` (contains
      overlay-handles + textarea code), `/clips-player.js`,
      `/auth/oidc/complete.html` — image webdist vs dev dist
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Gate battery vs container [checkpoint: e2beb3b]

- [x] Task: Run the FULL battery against the containerized server
      (localhost:8080): `m4_record`, `sessions_live`, `vod_live`,
      `search_live`, `perms_live`, `m4_crash` (container SIGKILL →
      restart → heal), bot envelope gate, `mixed-record`, `mixed-browser`,
      `editor-handles` — each exiting 0
      (note: checked-in `search_live`/`perms_live`/`vod_live` are
      browser-pass member drivers; their mechanics ran standalone —
      /tmp search + perms probes on dev and container, vod_live
      publish/record/hard-disconnect finalize verified via a RECORDINGS
      listing. Full report in the git note on e2beb3b)
- [x] Task: Triage + fix anything the battery exposes (own conventional
      commit per fix, failing gate as red/green evidence); re-run to green
      (all failures were harness bugs — probe grammar, one-shot bootstrap
      per fresh DB, root-owned data wipe, token extraction, stale-backlog
      expects; zero product defects)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: README + CHECKLIST refresh [checkpoint: 6256d2a]

- [x] Task: Compose env re-audit (grep server `GetValue`/`GetSection` vs
      compose env; `docker compose config` validates); README self-host
      section reflects mixed recordings (one sid, camera-on combined
      publish, bot --mixed) + editor interactions (handles, multi-line)
      (audit FOUND a real defect: QORD_CLIPS unpinned → clips died on
      container recreate; fixed bd6f45c, red→green vs the rebuilt image)
- [x] Task: `deploy/CHECKLIST.md`: add the mixed-recording pass (camera-on
      → ONE video pub → record → editor `mixed` chip + both segments) and
      the SessionPlayer/WatchStage LISTEN-test steps; keep <15 min total
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Final battery + tag v0.6.0 [checkpoint: 7750e59]

- [x] Task: Final clean-state battery: wipe `./data`, compose up fresh,
      full gate battery re-run green; `npm run selftest`,
      `dotnet test server/Qord.slnx`, `pnpm -r build` green
      (image rebuilt at the release commit; all ten gates green vs fresh
      DBs — m4_record, sessions_live, bot envelope gate, mixed-record,
      mixed-browser, editor-handles, vod mechanics + clip persistence
      (serve 200 → recreate → 200, validating the QORD_CLIPS fix),
      search probe, perms probe, m4_crash; selftest + 231/231 C# tests +
      workspace build green. One real fix en route: the editor-handles
      gate raced Chrome's provisional navigation and touched localStorage
      before a document committed — SecurityError 18, fixed 7750e59)
- [x] Task: Cut annotated tag `v0.6.0` on the final green commit (the
      tagged artifact is the verified artifact; no code changes in the
      tagging step)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)
