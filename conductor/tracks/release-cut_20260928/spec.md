# Spec: Release-Cut v0.6.0 — Container Re-verification + Self-Host Refresh

Track: `release-cut_20260928` · Type: Chore (release verification, no new
user-facing features) · Depends on: `m4-vod-selfhost_20260922` (deploy/ kit,
gate tools), `bot-file-playback_20260925`, `bot-core_20260925`,
`editor-polish_20260925`, `mixed-recordings_20260925`,
`editor-followups_20260928` · Status basis: owner-approved 2026-09-28

## Overview

Five tracks shipped since the v0.5.0 tag — every one changing the WEB
client (bot file playback + QordBot core, editor polish, mixed
audio+video recordings, editor interactions) — while the packaged
container still runs the v0.5.0-era bundle. The combined camera
publisher, mixed probe kind, overlay handles, and multi-line text have
never existed in a packaged image, and the three new live gates
(`mixed-record`, `mixed-browser`, `editor-handles`) have never been
pointed at a packaged single-file build. This track re-establishes the
self-host gate: rebuild the image at HEAD, run the full gate battery
(including the new gates) against the CONTAINER, refresh README/CHECKLIST
for the mixed + editor surface, and tag `v0.6.0` when green. The repo's
own rule applies: features slide, quality gates don't (handoff §7).

## Functional Requirements

1. **Image at HEAD builds and boots**: clean
   `docker compose up --build -d` from `deploy/`; fresh `./data`;
   bootstrap + invite tokens in logs; healthcheck (`GET /auth/methods`)
   green.
2. **Static surface parity**: the image's webdist equals the dev dist at
   HEAD — `/` web client, `/editor.html` + `/editor.js` (handles +
   textarea + filmstrip styling), `/clips-player.js`, `/c/<share>` page,
   `/auth/oidc/complete.html`.
3. **Container gate battery** (each exiting 0 against
   `http://localhost:8080`): `m4_record`, `sessions_live`
   (`Recording__MaxConcurrent>=3`), `m4_crash` (container SIGKILL →
   restart → RecoverOrphans), `vod_live`, `search_live`, `perms_live`,
   the bot envelope gate — plus the NEW gates: `mixed-record` (bot
   --mixed → real recording → standalone decode), `mixed-browser` (real
   Chrome: combined publish → record → clip → editor placement), and
   `editor-handles` (real Chrome: overlay select/drag/rotate/size +
   multi-line + filmstrip assertions).
4. **deploy/ + README refresh**: compose env re-audited against the
   server's config surface (no new knobs expected — verify); README
   self-host section reflects the mixed-recordings + editor-interactions
   surface; printed-token instructions still match container behavior.
5. **Owner checklist refresh** (`deploy/CHECKLIST.md`): steps gain the
   mixed-recording pass (camera-on → ONE combined sid → record → editor
   shows `mixed` chip + both segments) and the SessionPlayer/WatchStage
   LISTEN-test (the review's per-chunk-rate + scheduling fixes are
   browser-audio behaviors no automated gate can hear).
6. **Tag v0.6.0**: annotated tag on the final green commit; no code
   changes in the tagging step.

## Non-Functional Requirements

- Server code changes are not expected (server diff since v0.5.0 is one
  test file); if the battery exposes a defect, it lands as its own
  conventional commit with the failing gate as red/green evidence.
- Non-negotiables untouched: envelope-only SFU, golden control-line
  transcript, `npm run selftest` green.

## Acceptance Criteria

1. Clean-data container boot healthy; tokens printed once.
2. Static parity verified (image webdist == dev dist).
3. Every battery gate exits 0 against the container.
4. README + CHECKLIST refreshed; `docker compose config` validates.
5. Local suites green (`pnpm -r build`, all package tests, selftest,
   `dotnet test`).
6. Annotated tag `v0.6.0` cut on the final green commit.

## Out of Scope

- New features of any kind; macOS/Windows packaging passes (owner-run).
- Retroactive pairing/re-encode of old recordings.
- Auto-update channel work.
