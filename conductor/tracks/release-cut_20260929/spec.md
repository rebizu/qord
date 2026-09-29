# Spec: Release-Cut v0.7.0 — Container Re-verification + Self-Host Refresh

Track: `release-cut_20260929` · Type: Chore · Depends on:
`federation-client_20260928`, `moderation-core_20260929` ·
Status basis: owner-approved 2026-09-29

## Overview

Two feature tracks shipped since v0.6.0, both touching the wire protocol
(federation grammar, moderation verbs, empty-k=v values), the client bundle,
and the self-host surface (manifest, /join, CORS, moderation). This track is
the standing release discipline: rebuild the Docker image at HEAD, run the
gate battery (dev-tree gates + a container-targeted probe battery),
refresh the self-host docs for the new features, then tag v0.7.0 on the
final green commit.

## Requirements

1. **Image at HEAD** — clean-context `docker compose build`, fresh
   `./data`, boot check (tokens printed once, healthcheck green), static
   parity spot-checks + the NEW federation surfaces (`/.well-known/
   qord.json`, `/join/<token>` page, CORS headers).
2. **Battery** — dev-tree gates at HEAD (`federation`, `moderation`,
   `mixed-record`, `mixed-browser`, `editor-handles`, bot envelope gate)
   plus a container-targeted battery (m4_record, sessions_live, vod
   mechanics, search/perms probes, m4_crash heal, clip persistence) and a
   moderation round trip against the running container (kick/ban/mute/
   MSGDEL/ROLE_SET via node probes). Triage + fix anything exposed, one
   conventional commit per fix with red/green evidence.
3. **Docs refresh** — compose env re-audit vs `GetValue`/`GetSection`
   (NEW optional `Server__Name/Description/Icon`); README self-host section
   reflects federation + moderation; `deploy/CHECKLIST.md` gains the
   moderation pass (kick/ban/mute/tombstone/slowmode/BANLIST) and the
   federation pass (manifest, join link, switcher) — still <15 min total.
4. **Tag** — annotated `v0.7.0` on the final green commit; push main +
   tag.

## Out of scope

Feature work of any kind; native app version bump (still per-artifact);
CHANGELOG (none exists); migration of `deploy/data` (v0.6 data migrates
in place — spot-check only).
