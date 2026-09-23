# Spec: VOD Completion — Clip Share URLs + Live-Tail Replay

Track: `vod-completion_20260923` · Type: Feature (v0.2 tier, track 1 of 6) ·
Depends on: `m4-vod-selfhost_20260922` (recordings, range endpoint, clip
cutter), `users-invites_20260922` (roles/sessions) · Status basis:
owner-approved 2026-09-23

## Overview

Completes the v0.2 VOD tier on top of M4 recordings: members cut a clip in
the browser (proven in M4) and **upload it as an opaque byte blob** the
server stores and exposes under a short **public share link**
(`/c/<share-id>` — standalone player page, no login); and any in-progress
recording becomes **watchable live** through a dedicated in-app overlay that
grows with the file. The server never parses clip or recording payloads —
the envelope-only rule holds end to end.

## Functional requirements

1. **Clip upload (HTTP, session-authed)** — `POST
   /recordings/{id}/clips?token=ses_…&duration_ms=…` with the raw clip bytes
   the browser's cutter produced (header + media chunks + END). Server
   requires a session whose account is a member of the recording's room;
   rejects over `Clip:MaxBytes` with 413; stores bytes as an opaque flat
   file under `QORD_CLIPS` (default `./clips`) + a `clips` row (room,
   recording id, uploader uid, share_id, path, size, duration_ms,
   created_ms). `duration_ms` is self-reported by the cutting client (the
   server cannot parse timestamps — envelope-only). Share id: 8-char
   crypto-random base32, UNIQUE; mint-retry on collision (track-1
   storage-conflict rule).
2. **`CLIP` broadcast (WS, dual-contract, additive)** — `CLIP clip=<id>
   rec=<rec_id> state=minted|deleted`, relayed to the recording's room
   (RECORDING pattern) so open panels refresh live. New event kind in
   `@qord/protocol` + C# + golden fixture in one commit. No other new WS
   verbs — everything else is HTTP.
3. **Listing & deletion** — `GET /recordings/{id}/clips?token=ses_…`
   (member-gated) lists a recording's clips (uploader `name#discrim`, size,
   duration, created, share id). `DELETE /clips/{id}?token=ses_…` allowed to
   the uploader, a room admin/owner, or the instance owner — removes file +
   row; the share link 404s afterwards.
4. **Public share page** — `GET /c/{share_id}` serves a small static player
   page (complete.html pattern): resolves the clip, fetches bytes from
   `GET /clips/{id}/bytes` (range-supported, no session — the share id is
   the key), plays + keyframe-scrubs via `QovStreamingDecoder`. Page shows
   room, date, duration, size — **no member identities** (share links
   travel outside the community).
5. **Live-tail overlay** — "Watch live" affordance on `state=recording` rows
   in the recordings panel. Dedicated overlay player: polls file length
   ~1 s via the existing range endpoint, `extendIndex()` for newly landed
   chunks, timeline grows, play/scrub the grown window; tolerates a
   truncated mid-write tail; on `RECORDING state=stopped` it stops polling
   and hands off to the normal player.
6. **Caps & retention** — `Clip:MaxBytes` (default 64 MiB),
   `Clip:RetentionDays` (default 0 = keep forever; hourly sweep deletes
   expired clip files + rows). Clips are independent copies:
   deleting/expiring the parent recording does **not** delete clips.

## Non-functional requirements

- **Envelope-only preserved**: clip bytes stored and served opaquely;
  duration self-reported; no new server-side media parsing.
- Protocol contract lives twice: the `CLIP` event lands in TS + C# + golden
  fixture **in the same commit**.
- HTTP-first surface; 4xx for missing/malformed input, never a crash;
  range-served like recordings.
- Public page is a static asset + range bytes; no session material, no
  identity leakage.

## Gate (acceptance criteria)

1. Member cuts + uploads a clip; over-cap → 413; clip appears in the panel
   listing via the `CLIP` refresh with uploader attribution.
2. `/c/<share-id>` plays + scrubs in a fresh browser context with zero
   session state; shows room/date/duration only.
3. Delete by uploader or admin removes file + row; the share link then 404s.
4. Clip retention sweep removes expired clips (file + row); recordings
   untouched.
5. Watch-live overlay on a recording in progress grows on the ~1 s cadence,
   scrubs the grown window, and hands off cleanly to the finalized player
   on stop.
6. Envelope-only holds (review check); golden fixture covers `CLIP` on both
   sides.
7. Full battery green (selftest, dotnet, protocol suites, `pnpm -r build`)
   + a live two-browser pass (upload → share → live-tail).

## Out of scope

Recording mixing (standalone track, last in v0.2) · clip
titles/descriptions · per-clip passwords or link expiry · server-side
re-cutting · clip search · public live-stream links · transcoding.
