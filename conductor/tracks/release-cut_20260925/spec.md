# Spec: Release-Cut v0.5.0 — Container Re-verification + Self-Host Refresh

Track: `release-cut_20260925` · Type: Chore (release verification, no new
user-facing features) · Depends on: `m4-vod-selfhost_20260922` (deploy/ kit,
gate tools), `bot-api_20260924`, `clip-editor_20260924` · Status basis:
owner-approved 2026-09-25

## Overview

`deploy/` is frozen at the M4 track (2026-09-23) while 33 server commits
landed since — bots, clips + clip HTTP, editor `/edits`, recording sessions,
FTS search, watch-together, per-channel permissions — adding new SQLite
tables and HTTP surface the shipped image has never seen. This track
re-establishes the self-host gate: rebuild the single image at HEAD, run the
live gate battery **against the containerized server** (not the dev tree),
refresh compose/README for the post-M4 surface, add a repeatable owner-run
fresh-eyes checklist, and cut the repo's first version tag when green. The
repo's own rule applies: features slide, quality gates don't (handoff §7).

## Functional Requirements

1. **Image at HEAD builds and boots**: clean
   `docker compose up --build -d` from `deploy/`; fresh `./data`; bootstrap
   + invite tokens in logs; healthcheck (`GET /auth/methods`) green.
2. **Container gate battery**: the live gate tools run against
   `http://localhost:8080` (the container), all exiting 0 —
   `tools/gate/m4_record.ts` (record → serve → decode → scrub → clip),
   `tools/gate/m4_crash.ts` (SIGKILL → restart → RecoverOrphans heal, under
   container restart semantics), `tools/gate/sessions_live.ts` (3-track;
   `Recording__MaxConcurrent>=3`), `tools/gate/vod_live.ts`,
   `tools/gate/search_live.ts`, `tools/gate/perms_live.ts`, and the bot
   envelope gate (`tools/bots/example.ts --gate`).
3. **Static surface parity**: post-M4 assets present inside the image —
   `/clips-player.js`, `/auth/oidc/complete.html`, editor bundles at dist
   root, the `/c/<share>` page — nothing the dev tree serves is missing
   from the image's `webdist`.
4. **deploy/ + README refresh**: `deploy/docker-compose.yml` gains
   `Clip__MaxBytes` / `Clip__RetentionDays` env (defaults unchanged); the
   README self-host section documents the post-M4 surface (clips, bots,
   sessions, editor, watch, search) and matches the real config/env surface.
5. **Owner-run checklist** (`deploy/CHECKLIST.md`): numbered fresh-eyes
   install from clean `./data`, each step with command + expected outcome,
   <10 min target.
6. **Tag v0.5.0**: annotated tag on the final green commit; no code changes
   in the tagging step.

## Non-Functional Requirements

- Server code changes are **not** expected; if the battery exposes a
  defect, it lands as its own conventional commit with the failing gate as
  red/green evidence.
- Non-negotiables untouched: envelope-only SFU, golden control-line
  transcript (any wire change = both sides + fixture in one commit),
  `npm run selftest` green.

## Acceptance Criteria

1. `cd deploy && docker compose up --build -d` from clean `./data` →
   healthy container, tokens printed once in logs.
2. Every battery gate exits 0 against the container.
3. Static-surface spot checks pass inside the image.
4. Compose carries `Clip__*`; README matches reality; `CHECKLIST.md` walks
   to a working instance.
5. Full battery re-run green from a **clean** `./data` as the final state;
   `npm run selftest`, `dotnet test`, `pnpm -r build` still green.
6. `v0.5.0` tag exists on the final commit.

## Out of Scope

- v0.1 → current **DB upgrade-path test** (owner chose to defer; remains on
  the owner-debt list).
- Native app version alignment (stays 0.2.0); 3-OS packaging checklist.
- Non-linux-amd64 image builds (linux/amd64 only, as today).
- Executing the fresh-eyes walkthrough (owner-run; the checklist is the
  deliverable).
