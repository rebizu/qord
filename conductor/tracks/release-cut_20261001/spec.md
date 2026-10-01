# Spec: Release-Cut v0.9.0 — container re-verification at HEAD after the editor sprint

Track: `release-cut_20261001` · Type: Release cut · Depends on:
`editor-share-mix_20261001` + `editor-qol_20261001` (both shipped) ·
Status basis: owner-approved 2026-10-01 (full battery, parity included,
blocking owner pass, full doc re-audit)

## Overview

Two editor tracks landed since v0.8.0: edit sharing (new HTTP surface on
all three providers, `/e/<share>` replay pages) and the editor QoL pass
(honest durations, hover-scrubbing, overlay z-order/opacity/snapping/
wrap/fonts — EDL v4 + v5). Per the house pattern (v0.5.0 → v0.8.0), the
release is cut by re-verifying the PACKAGED container at HEAD — the dev
tree's green suites have repeatedly missed deployment-facing regressions
(v0.8.0's battery caught four) — then refreshing docs and tagging
v0.9.0. The owner-run listening + fresh-eyes passes are a BLOCKING
pre-tag checkpoint.

## Functional Requirements

1. **Image build**: rebuild the deploy image from HEAD exactly as a
   self-hoster would (`deploy/` compose path — multi-stage single-file +
   web dist), fresh data volume.
2. **Container battery** (against the packaged image, fresh database):
   the full standing gate set — reactions, moderation2, channels,
   federation, sessions, search, perms, m4_crash, cluster (its own
   docker postgres), mixed-record + mixed-browser — PLUS the editor
   gates (editor-handles, and mixed-browser's editor placement), PLUS
   the v0.8.0 served-client browser boot (headless Chrome → login →
   claimed session → chat view, zero console errors), PLUS a NEW
   edit-share probe (mint → `/e/<share>` replay as member → 403
   outsider → 404 unknown, against the container's HTTP surface).
   Standing gate-herding rules apply (fresh data per boot-consuming
   probe, `pkill chrome` between browser batteries, no `dotnet run` in
   gates, distinct free-port probes).
3. **Provider parity**: env-gated parity suites (Postgres + MySQL, the
   standing containers) — the edits-share migration and store methods
   are new on all three providers and their parity asserts exist; a
   provider-gate pass (reactions/moderation2/channels on PG + MySQL)
   per the v0.8.0 pattern, honoring the fresh-database rule.
4. **Dev-tree battery**: `pnpm -r build`, all package tests,
   `npm run selftest`, `dotnet test` at HEAD before the container work.
5. **Docs re-audit**: README (features + self-host quickstart),
   `deploy/CHECKLIST.md` (fresh-eyes owner checklist for v0.9.0),
   OPERATIONS.md (edits HTTP surface + share ids where it documents
   endpoints), PROTOCOL.md (expected: NO wire changes — confirm the
   golden transcript is untouched and say so), AGENTS.md already
   carries the track notes.
6. **Owner-run blocking checkpoint** (pre-tag): the gain/pan listening
   pass on a real export, a fresh-eyes editor pass (hover-scrub, snap,
   share links), and blessing of editor-qol's pending phase
   checkpoints — recorded in the CHECKLIST and the track's git notes.
7. **Tag v0.9.0** on the final commit; the tag note lists the shipped
   tracks (edit sharing, editor QoL) and the pan-monitor-only
   deviation.

## Non-Functional Requirements

- The battery runs against the PACKAGED image, never the dev tree's
  bin output (that is the point of the cut).
- Gate-herding lessons are honored (v0.8.0 list: external-SFU probes
  take `QORD_WS` + fresh tokens; each boot-consuming gate gets its own
  fresh data cycle; chrome cleanup between browser gates; parity
  containers run WITHOUT `--rm`).
- No product code changes unless the battery finds a regression —
  fixes land as track commits and re-run the affected gate.

## Acceptance Criteria

1. Dev-tree battery green at HEAD.
2. The packaged container boots and serves the client; the full gate
   battery + edit-share probe + browser boot pass against it.
3. Parity suites + provider gates green on Postgres and MySQL.
4. Docs re-audit committed (README, CHECKLIST, OPERATIONS, PROTOCOL
   confirmation).
5. Owner listening + fresh-eyes pass recorded as the blocking
   checkpoint.
6. Tag v0.9.0 exists with the shipped-tracks note.

## Out of Scope

- New features of any kind; product code changes without a battery
  failure.
- Native (AppImage/deb) re-packaging (unchanged since native-ga; the
  owner cuts those on the target OS when needed).
- The stereo-export follow-up and chat embeds of `/e/` links (future
  tracks).
