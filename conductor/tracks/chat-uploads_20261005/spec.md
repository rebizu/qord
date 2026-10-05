# Spec: Chat Uploads (`chat-uploads_20261005`)

## Overview

File/image sharing in chat — promised in handoff §3 MVP v0.1 ("Text chat:
markdown, persisted history, uploads") and never shipped; gap analysis
(2026-10-05) ranked it #3. Recordings/clips cover the A/V story; this covers
the daily currency (screenshots, docs, logs). Envelope-honest by
construction: uploads are opaque client-declared blobs — the server stores
bytes verbatim plus the client-declared filename/content-type as metadata
and NEVER interprets content. The WebSocket surface is untouched: sharing a
file = posting a message whose text contains the link (inline-clips
precedent), so the golden fixture gains nothing.

Scope confirmed by owner 2026-10-05 (v1 gap-analysis batch).

## Functional Requirements

### HTTP surface (no WS verbs change)

- `POST /rooms/{room}/uploads?token=<ses_>&filename=&content_type=` —
  standing room membership required (VOD-endpoint precedent; 403
  otherwise). Body = raw bytes; cap `Upload:MaxBytes` (default 25 MiB,
  413 — the endpoint reads at most one byte past the cap, clip-upload
  precedent). `filename` is sanitized to a basename, length-capped, and
  stored verbatim as declared (client-declared, never sniffed).
- Storage: `uploads` table — share id (8-char Crockford, `ShareIds`
  reuse, mint-retry), room, uploader_id, name, content_type, size,
  created_ms; bytes on disk under `QORD_UPLOADS` (compose env; paths
  ABSOLUTE at insert — clip-share precedent, twice now). Provider-neutral
  store seam + parity on SQLite/PG/MySQL.
- `GET /u/{share}/{filename}` — NO session: the unguessable share id IS the
  key (`/clips/{share}/bytes` precedent). Range processing (206) for large
  media; Content-Type served verbatim from the stored metadata; inline
  disposition. The path tail is opaque to the server (any tail serves the
  same bytes) — clients use the stored filename so image extensions drive
  client-side rendering. Unknown share → 404; file missing with a live row
  → 404 (documented; no self-heal v1).
- `DELETE /uploads/{share}?token=<ses_>` — uploader or account admin
  (account-level roles; clip-delete precedent). Removes row + file;
  messages that carried the link keep a dead link (honest, like the web).
  Lives on the `/uploads/*` prefix — static assets and bundles must NEVER
  live under `/u/*` or `/uploads/*` (the `/clips` 405-shadow trap's
  cousin).
- Caps/retention: `Upload:RetentionDays` (default 0 = forever), hourly
  sweep in Program.cs ONLY (retention precedent).
- CORS: `/rooms/*/uploads`, `/uploads/*`, `/u/*` join the token-bearing
  wildcard CORS scope (federation precedent) so the N-server client can
  upload against any origin it holds a session for.

### Client (apps/web)

- Attach affordance in the composer (button + paste/drop). Upload POSTs
  with the session from the ACTIVE ORIGIN's scoped store (v0.7.0 lesson —
  a direct `qord.session` read is a federation bug), then auto-posts a MSG
  whose text carries `/u/<share>/<filename>`.
- `parseUploadLinks` in @qord/protocol (parseClipLinks precedent: grammar,
  occurrence order, dedup) — image content types render an inline image
  card (lazy `img`, max-height bounded); everything else renders a file row
  (name + human size + download link). Raw text stays visible above the
  card, exactly like clip cards.
- No upload-progress UI in v1 (fetch + spinner state is enough at 25 MiB).

## Non-Functional Requirements

- Zero wire change: golden fixture untouched; MSG stays text.
- The server never decodes, thumbnails, or transcodes uploads (envelope-only
  spirit extended to HTTP blobs).
- ERR/HTTP-error-never-crash throughout; storage conflicts surface as
  StorageConflictException → 409-ish ERR handling per the storage seam.

## Acceptance Criteria

1. xUnit endpoint tests: membership 403, cap 413, range 206 round trip,
   verbatim content-type, no-session GET works, DELETE gates (uploader ok,
   other member 403, admin ok, unknown 404), sanitized filename.
2. Parity suites cover the uploads table on Postgres + MySQL.
3. Browser gate `pnpm --filter @qord/gate uploads`: member uploads a PNG →
   MSG lands → second member sees the inline image (CDP screenshot) →
   bytes download byte-identical → admin DELETE → GET 404s.
4. Compose env audit: `QORD_UPLOADS` wired like `QORD_CLIPS` (the
   CWD-relative/ephemeral-layer class of bug is a repeat offender).
5. Full battery green.

## Out of Scope

Thumbnails/transcodes (never); >25 MiB video (recordings exist); upload
editing/replacing; per-room quota UI (env caps only); virus scanning
(documented self-host responsibility); resumable/chunked upload; drag-out
downloads.
