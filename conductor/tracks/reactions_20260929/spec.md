# Spec: Message Reactions (`reactions_20260929`)

## Overview

Discord-style emoji reactions on chat messages: a fixed quick palette, aggregated
count chips under each message, reactor names on hover. Server-persisted in
SQLite, replayed with history, enforced with the same gates as chat. Envelope-only
stays untouched — reactions are control-line + SQLite only; the SFU never sees
media semantics.

Owner-confirmed scope (2026-09-29): **Feature** track; fixed quick palette;
one reaction per emoji per user (many emojis per user allowed); count chips with
names on hover.

## Functional Requirements

### Wire (golden fixture, BOTH sides, one commit)

- `REACT room= msg= emoji=<utf8>` / `UNREACT room= msg= emoji=` — toggle
  semantics per (message, user, emoji): REACT on an existing pair is an
  idempotent OK, UNREACT on a missing pair is an idempotent OK (ERR-never-aborts
  house rule). A missing message, unknown emoji outside the palette, or foreign
  room is an ERR.
- Direct replies first (`OK`), then a room broadcast: `REACTED msg= user= name=
  emoji= count=N` / `UNREACTED msg= user= emoji= count=N` — the aggregate rides
  every update so stateless clients converge. `name=`/`user=` present only for
  claimed accounts (additive-identity precedent).
- History replay: after the MSG backfill, one `REACTIONS msg= emoji= count=
  names=<escaped csv>` line per (message, emoji) group that has reactions,
  bounded (reactor names capped at 10).

### Storage (QordDb, idempotent migrate)

- `reactions` table: `message_id, user_id, emoji, created_ms` with
  `UNIQUE(message_id, user_id, emoji)`; UNIQUE races surface as conflicts →
  ERR, never a session abort (storage-conflict rule).
- `MSGDEL` cascades: deleting a message removes its reactions.

### Enforcement (MSG/SEARCH precedent)

- Requires a joined, authenticated session in the message's room.
- **Claimed account required** — anonymous (pre-account) members stay read-only;
  reactions are attributed, like bans.
- Bots refused via `RequireNotBot` ("bots are voice-only"), never a session abort.

### Client (apps/web, framework-free core where testable)

- Hover a message → quick palette bar: 👍 ❤️ 😂 😮 😢 🎉. Click toggles your
  reaction; own reactions highlight.
- Chips render under the message: emoji + count, `title` tooltip with reactor
  names. Tombstoned messages render no chips and no palette.
- Reaction state keyed by wire msg id; converges from backfill + live lines.

## Non-Functional Requirements

- No FTS interaction. No HTTP surface. No slowmode coupling: the 6-emoji palette
  bounds the spam surface (≤ 6 distinct REACTs per user per message).
- All grammar additive — existing verbs and fixtures untouched apart from new
  fixture entries.

## Acceptance Criteria

1. Golden transcript fixture executes green on BOTH @qord/protocol and
   Qord.Sfu.Tests in the same commit as the verbs.
2. Two claimed members react to one message: both see count chips converge;
   hover shows both names; UNREACT decrements live.
3. Reload (fresh AUTH): reactions replay from history with counts + names.
4. Anonymous session gets ERR; bot gets the voice-only ERR; non-member ERR;
   foreign room ERR; unknown message ERR.
5. MSGDEL removes chips everywhere and the rows are gone from the DB.
6. Full battery: selftest, dotnet, pnpm -r build green; a live gate proves the
   round trip end-to-end.

## Out of Scope

Free-form/full emoji picker; custom server emoji; reaction notifications;
reacting from the `/c` clip pages; reaction counts inside search results;
mobile-specific gestures.
