# Spec: Chat History Pagination (`history-pagination_20261005`)

## Overview

Chat history replays exactly the last 50 messages at AUTH and the protocol
has no way to fetch older ones — the data is persisted but unreachable from
any client. The gap analysis (2026-10-05) ranked this #2: for a persistent
community it reads as data loss. This track adds a paginated HISTORY verb
plus a "load older" affordance in the client.

Scope confirmed by owner 2026-10-05 (v1 gap-analysis batch). Wire grammar
lands as golden fixture + BOTH sides + docs/PROTOCOL.md in ONE commit
(non-negotiable #4).

## Functional Requirements

### Wire (golden fixture, BOTH sides, one commit)

- `HISTORY room= before=<msg id> [limit=]` — client → server.
  - Gate = chat eligibility: authenticated, joined to `room`; anonymous
    (name-only) sessions that are joined may read, exactly like the AUTH
    backfill they already receive. Bots refused via `RequireNotBot`
    ("bots are voice-only"), never a session abort.
  - `before=` is the message id to page strictly older than (RequireArg —
    missing args are ERRs, never session aborts). `limit=` defaults 50,
    clamped to ≤ 100 (clamp, not ERR — honest).
  - Unknown/foreign room, not-joined, bot → ERR.
- Reply: direct `OK` FIRST, then up to `limit` `MSG` lines in the SAME shape
  and ORDER as the AUTH history backfill (additive `user=`/`id=`/`deleted=1`
  fields ride along; tombstones replay as tombstones), then a terminator
  `HISTORY_DONE room= count= remaining=0|1` — own verb so a stateless parser
  can tell the replay burst from live traffic (SEARCH_ROW /
  RECORDINGS_ROW precedent). `remaining=1` means older messages may exist.
  An empty page is `OK` + `HISTORY_DONE count=0 remaining=0`.
- No broadcast ever results from HISTORY; nothing is stored; FTS untouched.

### Storage (per-provider, parity)

- Chat stores (SQLite / Postgres / MySQL) gain a page-before query:
  `WHERE room=@room AND id < @before ORDER BY id DESC LIMIT @n`, reversed to
  wire order by the caller. Parity pinned by the env-gated
  `PostgresParityTests` / `MySqlParityTests` suites.
- The `before` cursor is the stored message id (the `id=` the MSG lines
  already carry — MSGDEL handle).

### Client (apps/web)

- "Load older" control at the top of the message list in Chat.svelte, shown
  while the last page came back `remaining=1` (hidden once exhausted or the
  room has ≤ page-size messages).
- Prepending preserves the scroll anchor: the viewport stays pinned to the
  previously-oldest message — NO jump to bottom, NO jump to top.
- The per-connection cursor resets naturally on channel switching (a fresh
  SfuConnection per channel — channel-lifecycle precedent), so reopening a
  channel starts from the fresh 50-message backfill again.
- History pages fed to the notifications track's tracker as NON-unread
  (backfill semantics).

## Non-Functional Requirements

- Grammar strictly additive; existing verbs and fixture entries untouched
  apart from new fixture entries. ERR-never-aborts throughout.
- HISTORY is read-only: no slowmode coupling, no rate limit beyond the
  clamp (self-host scale); the reply is direct to the requester only —
  never relayed.

## Acceptance Criteria

1. Golden transcript fixture extended with HISTORY/HISTORY_DONE (full page,
   short page, empty page, tombstones in page) executes green on BOTH
   @qord/protocol and Qord.Sfu.Tests in the same commit as the verb, with
   docs/PROTOCOL.md updated in that commit.
2. Loopback xUnit: seed 250 messages → page three times through
   HISTORY calls, counts + ordering + remaining flags correct; ERR matrix
   (not joined, foreign room, bot, missing before=, unknown room).
3. Parity: the page query returns identical rows/order on SQLite, Postgres,
   MySQL (env-gated suites).
4. Browser gate: a member clicks "load older" — older messages prepend with
   the viewport pinned (CDP scroll assertion), button disappears when the
   history exhausts.
5. Full battery green.

## Out of Scope

Infinite scroll (a button is the v1 interaction); jump-to-message from
search results; server-side virtualization; message edits (the
message-editing track rides the same MSG lines additively later); exporting
history.
