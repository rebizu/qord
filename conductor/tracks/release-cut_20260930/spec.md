# Spec: Release-Cut v0.8.0 — Container Re-verification + Self-Host Refresh

Track: `release-cut_20260930` · Type: Chore · Depends on:
`channel-lifecycle_20260929`, `moderation-completion_20260930`,
`clustering_20260930` · Status basis: owner-approved 2026-09-30

## Overview

Five feature tracks and a hardening batch shipped since v0.7.0 (91
commits): message reactions, pluggable storage (Postgres/MySQL), explicit
channel lifecycle, moderation completion (audit/purge/disable/entry
policy), multi-node clustering via HOME sharding — plus the SQLitePCLRaw
CVE-2025-6965 fix and two dead-client web wiring fixes. Two of those mean
the CURRENTLY RUNNING deploy container is serving a web client that dies
at boot on vulnerable SQLite. This track is the standing release
discipline: rebuild and re-up the deploy container at HEAD, run the full
gate battery (dev-tree + container-targeted + provider parity), re-audit
the self-host docs, then tag v0.8.0 on the final green commit.

## Requirements

1. **Image at HEAD + re-up** — clean-context `docker compose build`,
   rebuild + restart the running `deploy-qord-1` container (it serves the
   dead web client and vulnerable SQLite today), fresh `./data` for the
   battery cycles, boot check (tokens printed once, healthcheck green),
   static parity spot-checks (web client BOOTS in a browser — the
   release gate that was missing), federation surfaces
   (`/.well-known/qord.json`, `/join/<token>`, CORS).
2. **Full battery** — dev-tree gates at HEAD for everything shipped since
   v0.7.0: `channels`, `reactions`, `moderation2`, `cluster` — plus the
   standing set (`federation`, `moderation`, `mixed-record`,
   `mixed-browser`, `editor-handles`, m4_record, sessions_live, m4_crash,
   bot envelope gate) and the search/perms probe pair. Storage parity:
   `QORD_TEST_PG`/`QORD_TEST_MY` suite runs, and at least one
   passthrough-capable gate (`channels` or `moderation2`) against a
   container Postgres or MySQL. Triage + fix anything exposed, one
   conventional commit per fix with red/green evidence.
3. **Full doc re-audit** — compose env re-audit vs every
   `GetValue`/`GetSection`/env read at HEAD (NEW since v0.7.0:
   `QORD_NODE_ID`, `QORD_PUBLIC_URL`, `QORD_IMPORT_DB` passthrough
   checks; clustering envs documented in the cluster compose variant);
   README self-host section reflects channels/reactions/entry
   policy/clustering; `deploy/CHECKLIST.md` re-timed with the clustering
   pass (steps 26–30, already drafted) and any channel-admin/reaction
   additions — still under 15 minutes total; `CHANGELOG.md` 0.8.0 entry;
   AGENTS.md release notes.
4. **Tag** — annotated `v0.8.0` on the final green commit; push main +
   tag.

## Acceptance criteria

1. `deploy-qord-1` runs the HEAD image; the served web client boots in a
   real browser to the login screen and into a claimed chat session.
2. Every gate in the battery is green on its own fresh cycle; parity
   suites green on Postgres and MySQL; zero `Fatal error` under the gate
   load.
3. `docker compose config` validates; every env var the server reads is
   documented in compose or OPERATIONS.md.
4. CHANGELOG 0.8.0 + README + CHECKLIST + AGENTS updated; tag `v0.8.0`
   cut on the final green commit.

## Out of scope

Feature work of any kind; native app version bump (still per-artifact);
clustering behavior changes (the two-node OWNER pass stays a checklist
item for the operator); migration of existing `deploy/data` (v0.7 data
migrates in place — spot-check only); historical back-tags.
