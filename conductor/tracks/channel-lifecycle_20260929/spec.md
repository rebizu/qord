# Spec: Channel Lifecycle & Administration

Track: `channel-lifecycle_20260929` · Type: Feature · Depends on:
`reactions_20260929` (ordering only) ·
Status basis: owner-approved 2026-09-29

## Overview

Channels are implicit today: a room springs into existence when someone
types its name and evaporates when the last member leaves. Nothing lists
them, nothing manages them, and the client is a single typed room. This
track makes channels **explicit first-class objects** — created, renamed,
ordered, categorized, and archived by admins — and gives the client its
missing Discord-shaped organ: a **channel sidebar** with click-to-switch.
Backward compatibility is explicitly waived (owner decision: no users yet);
the one-time costs (schema, migration backfill, wire additions) are taken
now, deliberately.

## Functional requirements

1.  **Explicit channel registry** — `channels` table keyed by name (name
    remains the wire identity everywhere): `name`, `kind` `text|voice`
    (advisory — no enforcement; a text channel still accepts voice as
    today), `topic`, `position`, `category_id` (nullable), `archived`. A
    `channel_categories` table (`id`, `name`, `position`). Bootstrap
    creates **general** (text) + **Lounge** (voice); the migration
    backfills a channel per room name already present in
    `room_members`/`messages`/`recordings` (uncategorized, kind text).
2.  **Listing** — `CHANNELS` (member-visible, bots included): replies
    `CHANNELS count=` + `CHANNEL_ROW name= kind= topic= pos= category=
    category_name= archived=` (RECORDINGS/RECORDING_ROW precedent).
    Members see active channels only; admins see everything (archived
    flagged).
3.  **Administration (owner/admin only; effective room-admin NOT
    sufficient — account `IsAdmin` like INVITE_MINT)**:
    - `CHANNEL_CREATE name= kind= [topic=] [category=]` — ERR on
      duplicate/unknown category/kind.
    - `CHANNEL_UPDATE name= [new_name=] [topic=] [kind=] [pos=]
      [category=]` — **rename** is a transactional cascade across every
      name-keyed table (`messages`, `room_members`, `room_settings`,
      `room_roles`, `mod_actions`, `recordings`, `recording_sessions`,
      `clips`, `bots`, `edits`) plus the live `RoomRegistry` entry and
      joined sessions' `RoomName`.
    - `CHANNEL_ARCHIVE name=` / `CHANNEL_UNARCHIVE name=` — no hard
      delete exists. Archiving kicks live members (KICK teardown
      precedent), refuses new JOINs, drops the channel from member
      listings; history/recordings/settings are untouched and return on
      unarchive.
    - `CATEGORY_CREATE name=` / `CATEGORY_UPDATE name= new_name= pos=` /
      `CATEGORY_DELETE name=` — deleting a category uncategorizes its
      channels. Uncategorized channels sort first, then categories by
      position, channels by position within.
4.  **Broadcasts** — every mutation relays one `CHANNEL` line carrying
    the full row to all members of all channels (SETTINGS precedent for
    state-carrying lines; no per-member variance), so stateless clients
    converge. OK replies first, broadcast after (fire-and-forget).
5.  **LEAVE + switching** — new `LEAVE` verb: leaves the current room in
    place (membership row kept — standing membership is invite-granted
    and unchanged), relays `LEFT`, and the connection may `JOIN` another
    channel without reconnecting. The client switches channels as
    LEAVE→JOIN on one socket.
6.  **Join discipline** — `JOIN` of an unknown or archived channel →
    `ERR "no such channel"` / `ERR "channel archived"` (never a session
    abort); `INVITE_MINT room=` requires the channel to exist; the
    `/join` deep-link against an archived channel surfaces the ERR.
7.  **Client** — channel sidebar grouped by category (uncategorized
    first), kind icons (text/voice), click-to-switch via LEAVE→JOIN,
    topic tooltips; admin **channel panel**: create, edit
    (rename/topic/kind/category/position up-down), archive/unarchive
    (archived section), category create/rename/reorder/delete. The voice
    panel switches channels with the same LEAVE→JOIN flow.
8.  **Wire discipline** — golden transcript fixture extended and executed
    by BOTH `@qord/protocol` and `Qord.Sfu.Tests` + PROTOCOL.md in the
    same commit; missing params precede permission checks (params-first
    convention); every refusal is ERR, never a session abort.

## Non-functional requirements

- **Provider-neutral from birth**: `channels`/`channel_categories` tables
  + store family land for SQLite, Postgres, AND MySQL in this track
  (parity tests each), riding the Phase-2 migration runners
  (`user_version` 6; `schema_migrations` v2). Dapper materialization
  rules from the storage track notes apply.
- Envelope-only untouched: channel management is metadata; the media path
  never learns about it beyond the room key.
- Existing rooms without registry rows keep working after migration
  (backfill guarantees rows); servers that never adopt the admin verbs
  behave as before plus a sidebar.
- Framework-free grammar in `@qord/protocol`, node-tested; client
  components Svelte, composition wiring checked against BOTH
  compositions (the four-time trap).

## Gate (acceptance criteria)

1.  Suites green: `npm run selftest`, `pnpm -r build`,
    `dotnet test server/Qord.slnx`, new node suites.
2.  Loopback xUnit: create/list/update (rename cascade verified across
    messages+members+recordings)/archive-kicks/unarchive/LEAVE→JOIN
    switching/category CRUD; admin-vs-member verb matrix exact; JOIN of
    unknown/archived channels ERRs.
3.  Parity: channel store scenarios green against Postgres and MySQL
    (env-gated suites extended).
4.  Golden transcript + PROTOCOL.md both sides, one commit.
5.  Live gate (`tools/gate channels`): admin + member node clients —
    create/rename/see broadcast/switch/archive round trip.
6.  Owner-run visual pass: sidebar, admin panel, switching.

## Out of scope

Hard delete/purge of channels (archive only); enforced kind restrictions;
private/hidden channels; member-created channels; drag-and-drop
reordering (position up/down buttons only); DMs; channel-level E2EE;
server icons/emoji.
