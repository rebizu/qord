# Spec: Message Editing (`message-editing_20261005`)

## Overview

Messages are delete-only today (tombstones); editing is the expected
sibling for a chat product (polish list, gap analysis 2026-10-05).
Author-only edits, additive wire, FTS reindex falls out of the existing
AFTER UPDATE OF text trigger — pinned by test, not assumed (the
moderation-core track learned that the UPDATE trigger is what keeps
tombstones search-honest; the same trigger is what keeps EDITS
search-honest).

Scope confirmed by owner 2026-10-05 (v1 polish batch). Design proposed.

## Functional Requirements

### Wire (golden fixture, BOTH sides, one commit, docs/PROTOCOL.md same commit)

- `MSGEDIT room= msg= text=` — client → server.
  - **Author-only**: moderators may delete others' messages but may NOT
    edit them (authorship integrity — deliberate asymmetry with MSGDEL).
  - Claimed accounts only: anonymous senders (`sender_uid = 0`) are
    unattributable → ERR. Bots refused via `RequireNotBot`. Tombstoned
    messages refuse (delete, don't blank, an edit). No time window in v1.
  - `text=` must be non-empty (empty k=v VALUES are legal wire, but an
    empty edit ERRs — removal is MSGDEL's job). Missing args are ERRs
    (RequireArg), never session aborts.
  - Not slowmode-coupled (an edit is not a post — reactions precedent).
- Reply: direct `OK`; then a room-wide broadcast
  `MSGEDITED msg= user= name= text= edited_ms=` — stateless clients
  converge; the author receives her own relay copy (BroadcastAsync
  excludes nobody — REACTED precedent). `user=`/`name=` always present
  (author-only). `edited_ms=` is server-stamped.
- History replay: MSG gains additive `edited_ms=` (absent/empty = never
  edited); tombstones unaffected (`deleted=1` wins).
- FTS: the existing `AFTER UPDATE OF text` trigger reindexes the row — a
  test must pin that SEARCH returns the NEW text and not the old (the
  trigger exists since moderation-core; pin it for edits explicitly).
- No storage beyond the messages row (`text`, new `edited_ms` column —
  additive ALTER per provider, user_version / schema_migrations).

### Client (apps/web)

- Hover menu gains Edit on OWN messages only. Inline textarea replaces the
  rendered text: Enter saves, Esc cancels, empty text disables save.
- Edited messages render an "edited" suffix (markdown-lite track's
  renderer, when landed, renders the new text).
- Reducer path node-tested in @qord/protocol (apply MSGEDITED to a message
  list; history `edited_ms` → suffix; self vs others' edits).

## Acceptance Criteria

1. Golden transcript fixture with MSGEDIT/MSGEDITED + edited replay
   executes green on BOTH sides in one commit; PROTOCOL.md same commit.
2. Loopback xUnit ERR matrix: non-author (incl. a moderator!) ERR, bot ERR,
   anonymous ERR, tombstone ERR, foreign room ERR, missing/empty text= ERR;
   happy path: OK + broadcast with server-stamped edited_ms; reload replays
   the edited text + edited_ms.
3. Search honesty: after an edit, SEARCH returns the new text and not the
   old (trigger-pinned), on SQLite AND in the PG/MySQL parity suites
   (their native FTS paths rewrite the column).
4. Browser gate: two members — B sees A's edit live and after reload;
   A cannot edit B's message (refusal surfaces as ERR toast, never a
   disconnect).
5. Full battery green.

## Out of Scope

Edit history / text-diff audit (AUDIT logs the verb outcome only);
moderator edits; edit-window limits; edit notifications (the notifications
track is mention-driven); editing embed cards' targets (link edits just
re-parse).
