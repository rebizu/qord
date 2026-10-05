# Spec: Typing Indicators (`typing-indicators_20261005`)

## Overview

A small composition signal that was never promised but is cheap and
expected (polish list, gap analysis 2026-10-05). Ephemeral by design: no
storage, no history, no FTS — a live-only room broadcast. Wire grammar
lands as golden fixture + BOTH sides + docs/PROTOCOL.md in ONE commit.

Scope confirmed by owner 2026-10-05 (v1 polish batch).

## Functional Requirements

### Wire

- `TYPING room=` — client → server.
  - Gate = chat eligibility: authenticated + joined (anonymous-but-authed
    members may announce — they can chat; MSG precedent). Bots refused via
    `RequireNotBot`. Foreign/not-joined room → ERR (never a session abort).
  - Rate: token bucket ≈ 1 per 2s per session (KEYFRAMEREQ precedent).
    Over-bucket → `OK`, NO relay (the bucket bounds the spam surface
    without erroring typers).
- Reply: `OK`. Relay: `TYPING room= user= name=` to the whole room —
  BroadcastAsync excludes nobody (REACTED precedent); the sender's own
  copy arrives and clients ignore self. `user=`/`name=` present only for
  claimed accounts (additive identity precedent); anonymous typers relay
  with their name= only.
- Ephemeral: nothing stored, nothing replayed in history backfill or
  HISTORY pages, no FTS interaction, no HTTP surface.

### Client (apps/web)

- Composer-side indicator: "A is typing…" / "A and B are typing…" /
  "several people are typing" (≥ 3), positioned above the composer.
- 4-second expiry per typer; a TYPING line refreshes it; that user's MSG
  clears it immediately. Own lines never render.
- Client sends TYPING at most once per 2s while composing (keystroke
  stream → throttle, node-tested in @qord/protocol together with the
  reducer: add/refresh/expiry/clear-on-MSG/self-ignore).

## Acceptance Criteria

1. Golden transcript fixture with TYPING / TYPING relay executes green on
   BOTH sides in one commit; PROTOCOL.md same commit.
2. Loopback xUnit: relay reaches all joined members (including sender),
   over-bucket burst relays once per window, anonymous name-only typer
   relays, bot ERR, not-joined ERR; nothing in history backfill.
3. Browser gate: two members — B types, A sees the indicator within a
   second, it expires ~4s after B stops, B's message clears it instantly;
   A's own typing never shows to A.
4. Full battery green.

## Out of Scope

Typing indicators outside chat (search box, editor); per-channel opt-out;
"X is typing" in member lists/roster; read receipts (a different,
heavier feature — deliberately not here).
