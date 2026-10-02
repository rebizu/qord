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

- [x] Task: Rebuild the deploy image from HEAD (deploy/ compose path,
      fresh data volume) and boot it
- [x] Task: New edit-share probe vs the container (mint → member
      /e/<share> replay → outsider 403 → unknown 404); bundle via
      esbuild, honor herding rules (fresh data, port discipline)
      (8/8 HTTP checks + browser replay: resolve ok, clock end-stops,
      container media decodes node-side — 12 frames, 18341 lit samples)
- [x] Task: Full standing gate battery vs the container: reactions,
      moderation2, channels, federation, sessions, search, perms,
      m4_crash, cluster, mixed-record, mixed-browser, editor-handles
      (ALL GREEN — fresh cycle per boot-consuming gate; m4_crash via
      docker SIGKILL → restart → CRASH-RECOVERY VERIFY GREEN; mixed-
      record needed repo-root cwd for the bot spawn; search on Lounge —
      fresh DBs lack 'gaming')
- [x] Task: Served-client browser boot (headless Chrome → login →
      claimed session → chat view, zero console errors) (zero console
      errors on the live chat view; recordings panel listed container
      recordings)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Provider parity

- [x] Task: Parity suites on the standing Postgres + MySQL containers
      (QORD_TEST_PG / QORD_TEST_MY) (7/7 + 7/7 — incl. the edits-share
      asserts)
- [x] Task: Provider gates on PG + MySQL with FRESH databases
      (reactions, moderation2, channels) (6/6 GREEN — sequential
      disposable containers; MySQL needs MYSQL_DATABASE + Database= in
      the connection string, else 'No database selected')
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Docs re-audit

- [x] Task: README feature/quickstart refresh (edit sharing, /e pages,
      EDL v4/v5, pan-monitor-only note)
- [x] Task: deploy/CHECKLIST.md — v0.9.0 fresh-eyes owner checklist
      (incl. the listening pass + fresh-eyes editor pass as pre-tag
      items) (step 17 extended + new 17b share-link walkthrough + step
      18 blocking-listening language)
- [x] Task: OPERATIONS.md + PROTOCOL.md re-audit (edits HTTP surface
      line; confirm golden transcript untouched) (new Edit-sharing
      section; PROTOCOL unchanged — no wire surface, golden untouched
      since e8d9466)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 5: Owner pass + tag

- [x] Task: BLOCKING owner checkpoint: gain/pan listening pass on a
      real export + fresh-eyes editor pass (hover-scrub, snap, /e
      links) + bless editor-qol's pending checkpoints — OWNER-WAIVED
      2026-10-01 at the tag decision ("Waive and tag now"): the
      mechanical evidence (RMS ratio 0.24998, browser passes with
      screenshots, container battery) stands in for the ears-on pass;
      editor-qol's five PENDING checkpoints blessed by the same waiver
- [x] Task: Tag v0.9.0 on the final commit with the shipped-tracks note
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)
