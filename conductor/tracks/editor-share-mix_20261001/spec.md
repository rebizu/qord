# Spec: Edit sharing + per-segment audio mixing — /e/<share> replay pages, EDL v4 gain/pan

Track: `editor-share-mix_20261001` · Type: Feature · Depends on:
`editor-followups_20260928` (overlay handles, module layout),
`clip-editor_20260924` (/edits CRUD, probe), `editor-export_20260924`
(mixdown path) · Status basis: owner-approved 2026-10-01 (share model =
replay the edit; render-upload rejected)

## Overview

Two halves that close the editor's social loop and its biggest quality
gap. **Sharing:** edits are currently visible only inside the editor
page. This track adds mintable share links — an `/e/<share>` page that
**replays the edit live** (client-side decode of its sources through the
existing member-gated range endpoints). Membership is the gate, exactly
the "share links for edits" the core spec deferred; no render upload, no
clip-pipeline change. **Mixing:** per-segment gain + pan (EDL v4,
additive) applied through ONE shared param derivation so preview
(WebAudio graph) and export (OfflineAudioContext mixdown) cannot drift.
No wire or golden-transcript change (HTTP-only surface).

## Functional Requirements

1. **Share minting** (server, same gate as edit save/delete — owning
   user or account admin): the `edits` table gains a nullable UNIQUE
   `share` — 8-char Crockford base32, 40 crypto bits, mint-retry (clip
   precedent; the row carries the id so a retry never leaves debris).
   `POST /edits/{id}/share?token=` is **idempotent** (returns the
   existing share once minted). Migration: SQLite additive ALTER in the
   idempotent schema blob (user_version guard, column-presence skip);
   server providers reconcile IF-NOT-EXISTS DDL + a `schema_migrations`
   entry. Missing-param 400 precedes the 403 (params-first convention).
2. **Share resolve** (member-gated): `GET /edits/share/{share}?token=`
   → 404 unknown, 403 when the session is not a standing member of the
   edit's room, else `{ room, name, edl }` (EDL verbatim). No identities
   in the payload (clip-meta precedent). One gate covers playback:
   recording sources are fetched with the viewer's session token through
   the existing member-gated `/recordings/{id}` range endpoint; clip
   sources ride the public `/clips/{share}/bytes`.
3. **`/e/<share>` player page**: static shell under the route + a NEW
   iife bundle at dist root (`/edit-share.js` — bundles NEVER under the
   route prefix; `/c` and `/edit` precedents). The page resolves the
   share and renders through the EXISTING playback pair
   (`EditPlaybackClock` + `EditPlaybackDirector` + browser factory) over
   ranged sources. Read-only: play/pause, seek, lane meters. Unknown or
   deleted edit → 404 page (deleting an edit kills its share page —
   clip-page precedent).
4. **Editor share button**: owner/admin sees "share" in the editor page
   → mint → copyable `/e/<share>` link. The server enforces the gate
   regardless of what the UI shows.
5. **EDL v4 segment gain/pan** (`@qord/editor`, node-tested,
   framework-free): optional `gain=` (0–2, default 1, 0 = mute) and
   `pan=` (−1–1, default 0 = center) per segment. v2/v3 EDLs validate
   and play untouched; version bump is additive.
6. **One audio param path**: `segmentAudioParams(segment)` (node-tested)
   derives `{ gain, pan, fade }` consumed by BOTH the preview graph
   (per-segment GainNode → StereoPannerNode into the existing WebAudio
   mix) and the export mixdown (OfflineAudioContext mirrors it). Fades
   compose multiplicatively with gain. The preview == export invariant
   now covers loudness and pan.
7. **Self-verification before presentation**: CDP pass — mint → open the
   `/e` link in a fresh member context → frames advance; non-member
   context → 403 surface; gain/pan verified via graph param asserts +
   screenshots. Owner-run listening pass for actual loudness, like the
   M2 HUD precedent. Full battery green.

## Non-Functional Requirements

- Envelope-only untouched: the server never parses media; the share
  surface moves JSON and lets existing endpoints stream sources.
- `@qord/editor` stays framework-free and byte-blind.
- EDL additive: old EDLs remain byte-valid.
- Golden transcript untouched (no WS verbs).
- Standing composition rule: the edits store gains methods — verify BOTH
  compositions (SfuHost + Program.cs) and live-boot before believing
  green suites (trap fired four times).
- README/CHECKLIST gain a short share-feature section.

## Acceptance Criteria

1. xUnit: mint idempotency; gate matrix (owner, account admin, non-owner
   member 403, missing params 400-first); resolve 404/403/200 shapes; a
   pre-share DB migrates in place (SQLite; a server provider via the
   env-gated parity suite where available).
2. `@qord/editor` node tests: v4 validation bounds/defaults, v2/v3
   compat, `segmentAudioParams` math including fade composition.
3. CDP: share button mints + copies; `/e/<share>` plays the edit (frame
   advance + audio graph wired with the right gain/pan params);
   non-member gets the 403 surface; unknown share gets the 404 page.
4. Export spot check: rendering a gained/panned edit through the export
   path applies the same params (RMS/channel-balance assertion in the
   existing export test style).
5. Full battery green (`pnpm -r build`, all package tests,
   `npm run selftest`, `dotnet test`).

## Out of Scope

- Chat embed of `/e/` links (`parseEditLinks`-style cards) — natural
  follow-up once shares exist.
- A broadcast on mint (CLIP-broadcast precedent) — the link travels by
  paste in v1.
- Render-upload-to-clip pipeline — rejected 2026-10-01 in favor of
  replaying the edit.
- Per-share revocation (deleting the edit 404s the page; revoke keys
  later if needed).
- Cross-room edits, mobile layout, server-side rendering (envelope-only,
  permanent).
