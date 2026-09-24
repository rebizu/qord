# Spec: Bot API — Bot Accounts, bot_ Tokens, Voice Publish

Track: `bot-api_20260924` · Type: Feature (v0.3 tier, track 4 of 4) ·
Depends on: `users-invites_20260922` (identity/token model),
`m1-voice_20260921` (audio publish path) · Status basis: owner-approved
2026-09-24 (bot accounts + bot_ tokens, voice-only publish, example bot +
docs, WS verbs + HTTP admin endpoints).

## Overview

Bots are first-class room citizens that emit audio: an admin mints a bot
account (own identity, `name [bot]` in participant lists) with a
revocable `bot_` token; the bot connects over the same WebSocket, joins
its room, publishes one audio sid, and streams QOV-S audio chunks exactly
like a voice participant — "music bots emit Opus chunks" (handoff §v0.3).

## Functional requirements

1. **Bot accounts & lifecycle** — admin-gated `BOT_MINT name= room=`
   creates a users row (role `bot`, auto discriminator) plus a `bot_`
   token (SHA-256 hashed at rest, returned ONCE in the mint reply) and
   standing membership in the room (room_members). `BOT_LIST` returns
   `BOT_ROW id= name= room= created_ms= revoked=` rows; `BOT_REVOKE id=`
   invalidates the token (AUTH refuses) without deleting the account.
   Mirror HTTP admin endpoints: `POST /bots`, `GET /bots`,
   `DELETE /bots/{id}` (admin `token=` gated; token in the POST response
   only).
2. **Bot authentication** — `AUTH bot_…` resolves the bot account and
   attaches it to the connection (role `bot`); the bot then JOINs its
   room like any client. Revoked tokens refuse AUTH. Bots appear in
   member lists/participants with their name; clients can recognize the
   bot role from IDENT (`role=bot`).
3. **Voice-only enforcement** — a bot-role session may publish exactly
   one audio sid; a second audio PUBLISH, any video PUBLISH, MSG send,
   SEARCH, and RECORD_START are ERRs ("bots are voice-only"), never
   session aborts. Receiving room control lines (chat messages, joins,
   WATCH) works as normal. Account-level admin verbs are refused (bots
   are never admins).
4. **Example bot + docs** — `tools/bots/example.ts`: a runnable node bot
   (AUTH bot token → JOIN → publish audio sid → stream synthesized audio
   through the QOV audio encoder used by the voice path) — doubles as the
   live-gate driver. README/AGENTS document the lifecycle.

## Non-functional requirements

- Token hashing/lifecycle mirrors the session-token model (hashed at
  rest, `TokenSecrets`); zero new runtime dependencies on either side.
- Dual contract: new verbs/replies golden-pinned (TS + C# + fixture) in
  one commit. HTTP endpoints validated in xUnit (MapBots), no golden
  surface (HTTP precedent: recordings/clips endpoints).
- Enforcement lives server-side in the verb dispatch (role checks), not
  client convention.

## Gate (acceptance criteria)

1. Store: bot mint round-trips (unique name/discrim, hashed token),
   revoke refuses AUTH, membership row created. Unit-tested.
2. Wire: non-admin BOT_MINT → ERR; mint reply carries the token once;
   bot AUTH attaches identity (IDENT role=bot) and JOIN works; second
   audio PUBLISH / video PUBLISH / MSG ERR; chat receive works.
   Golden dual contract in one commit.
3. HTTP: POST creates + returns token once; GET lists; DELETE revokes;
   non-admin token → 403. xUnit-tested.
4. Live: the example bot streams into a room and a browser participant
   sees `name [bot]` in the participant list with audio chunks arriving.
   Full battery green (selftest, dotnet, protocol, `pnpm -r build`).

## Out of scope

Bots sending chat/video · bot text-to-speech or music decoding
(the example synthesizes) · per-bot rate limits beyond the one-audio-sid
rule · bot management UI · bot-to-bot DMs · cross-room bots (one room
per bot token) · HTTP streaming ingest.
