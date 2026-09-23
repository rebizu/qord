# Spec: Message Search — Per-Room Full-Text Search

Track: `message-search_20260923` · Type: Feature (v0.2 tier, track 2 of 6) ·
Depends on: `m0-foundation_20260921` (chat persistence, control-line
protocol), `users-invites_20260922` (membership) · Status basis:
owner-approved 2026-09-23

## Overview

Adds per-room full-text search over persisted chat history: an **FTS5
index** kept in sync by SQLite triggers, a **`SEARCH` control verb**
(golden-pinned dual contract) replying ranked `SEARCH_ROW`s, and a
**header search box** with an inline results panel. Zero new dependencies
— FTS5 ships inside the bundled SQLite.

## Functional requirements

1. **Index (SQLite)** — external-content FTS5 table `messages_fts` over
   `messages(text)` (`content='messages', content_rowid='id'`, no text
   duplication), populated by an `AFTER INSERT` trigger so no writer can
   forget it; an idempotent `INSERT INTO
   messages_fts(messages_fts) VALUES('rebuild')` backfills existing
   history at schema init. Messages are append-only, so no delete trigger.
2. **Verb** — `SEARCH room=<escaped> q=<escaped> [limit=N]`,
   member-gated (unauthenticated / non-member → `ERR`; missing args →
   `ERR`, never session abort). `limit` defaults to 20, values above 50
   clamp to 50; empty/whitespace `q` → `ERR "empty query"`.
3. **Replies** — `SEARCHED count=N` then N `SEARCH_ROW msg=<id>
   room=<escaped> from=<escaped> ts=<ms> text=<escaped>` (own verb so
   stateless parsers distinguish rows from the count line,
   INVITES/RECORDING_ROW precedent), ordered by bm25 relevance
   best-first, ties by msg id descending.
4. **Query handling** — the user's double-quotes are escaped before
   `MATCH`; an FTS5 syntax error falls back to a fully-quoted phrase
   match, so unusual input degrades to a search instead of an `ERR`.
5. **UI** — search input in the main-pane header; Enter runs the search;
   an inline results panel under the header lists sender, timestamp,
   text; close button and ESC clear it. Results are view-only — no
   jump-to-message.
6. **Dual contract** — `Verbs.search` + `searched`/`searchRow` events in
   `@qord/protocol`, `SfuLines` builders + C# handler, and golden fixture
   entries land in one commit.

## Non-functional requirements

- Standard verb semantics: malformed args → `ERR`, never a session
  abort; storage conflicts → `ERR`.
- Zero new dependencies (FTS5 ships in SQLitePCLRaw's bundled SQLite).
- Cost bounded: `LIMIT` enforced in SQL, per-room filter via the rowid
  join; the synchronous trigger cost on chat writes is negligible for
  SQLite.

## Gate (acceptance criteria)

1. Store: inserted messages (including pre-FTS rows via rebuild) are
   findable; ordering is best-first; rooms are isolated (no cross-room
   leaks); limit clamps.
2. Wire: member search round-trips `SEARCHED` + `SEARCH_ROW`s over a
   real socket; non-member → `ERR`; malformed `q`/`limit` → `ERR`, never
   an abort; golden fixture pins all three lines on TS + C# + fixture in
   one commit.
3. Client: Enter in the header box renders the ranked results panel
   (sender/ts/text); close and ESC clear it; node tests cover the verb
   builder and both parsers.
4. Migration: a database with messages predating the FTS table becomes
   searchable after a restart (rebuild covered by a store test).
5. Full battery green (selftest, dotnet, protocol suites,
   `pnpm -r build`) + a live browser pass: send messages, search from
   the header box, see ranked results, verify another room's messages
   never appear.

## Out of scope

Jump-to-message / scrollback · cross-room and global search · date and
author filters · pagination beyond `limit` · attachment search · message
edit/delete (chat is append-only today).
