# Spec: Moderation Core — Kick/Ban/Mute, Message Deletion, Slowmode, Moderator Role

Track: `moderation-core_20260929` · Type: Feature · Depends on:
`federation-client_20260928` (ordering only; no code dependency) ·
Status basis: owner-approved 2026-09-29

## Overview

The server can *admit* (invites, thresholds) but never *expel or clean up* —
verified: no kick/ban verbs, no message takedown, zero chat rate limiting, and
`PRESENCE` mute is self-reported. This track adds the moderation floor:
**who may be here** (kick/ban), **what text persists** (deletion + FTS
integrity), **who may speak** (enforced mute + slowmode), and **who may
moderate** (account-level moderator role). Envelope-only is preserved and
sharpened: moderation is access control + text lifecycle — the SFU never
inspects content, documented as intentional.

## Functional requirements

1.  **Moderator role + `ROLE_SET user= role=`** — new account role
    `moderator` between member and admin. Moderation verbs accept
    owner/admin/**moderator**; *admin-only* verbs (INVITE_MINT,
    SETTINGS_SET, ROOM_ROLE, RECORD_START, SESSION_START, BOT_MINT) stay
    owner/admin. `ROLE_SET` is **owner-only** (verified: no role-grant
    mechanism exists today — roles are set only at account creation,
    IdentityStores.cs:84); replies `ROLE user= role=`; changing own role
    refused.
2.  **`KICK room= user=`** — effective room moderation admin (account role
    folds up, room_roles `admin` counts); removes room membership and
    closes the target's session in that room; `OK` first, then `KICKED
    room= user= by=` relay to the room (dedicated verb — stateless-parser
    precedent). Anonymous members are kickable by room-name resolution.
3.  **`BAN room= user= [expires_ms=] [reason=]` / `UNBAN room= user=` /
    `BANLIST room=`** — `mod_actions` table (room, user_id, kind
    `ban`|`voice_mute`, expires_ms nullable = permanent, reason, created_by,
    created_ms); lazy expiry check at enforcement + hourly sweep cleanup
    (Program.cs only). Enforcement at the three existing entry seams: AUTH
    standing-membership check, JOIN, CLAIM post-mint (catches
    mint-then-claim). Ban removes live membership + kicks. `BANLIST` replies
    `BANS count=` + `BAN_ROW` (INVITES/INVITE precedent). Bans are
    account-scoped — anonymous members can't be banned (documented limit;
    entry control for them = invites + later `allow_anonymous`).
4.  **`MUTE room= user= [expires_ms=]` / `UNMUTE room= user=`** — same
    `mod_actions`, kind `voice_mute`; enforced at the audio PUBLISH +
    audio-sid SUBSCRIBE gate (same seam as `voice_min`); an active publish
    is torn down server-side on mute (permission-level, envelope-only
    untouched).
5.  **`MSGDEL msg=`** — author or moderator; tombstone (text cleared,
    `deleted` flag set), `MSGDEL msg=` relay, history replay marks
    tombstones; **FTS integrity: AFTER DELETE trigger on `messages`
    (external-content `messages_fts` delete command) so search never serves
    deleted text** — the known trap, tested explicitly.
6.  **Slowmode** — `SETTINGS_SET` gains additive `slowmode_s=` (default 0 =
    off, per-room); MSG handler enforces the per-session inter-message gap
    server-side; too-fast = ERR, never an abort. SETTINGS broadcast line
    shape grows the field (fixture updated).
7.  **Wire discipline** — new verbs KICK/BAN/UNBAN/MUTE/UNMUTE/MSGDEL/
    BANLIST/ROLE_SET; new server lines KICKED/MSGDEL/BANS/BAN_ROW/ROLE;
    golden transcript **both sides + PROTOCOL.md in the same commit**. All
    moderation refusals are ERRs, never session aborts; missing-params
    checks precede permission checks (params-first, /bots convention).
8.  **Client** — member-list context actions (kick/ban/mute) for moderator+,
    self-delete on own messages, deleted-message placeholder in history and
    live, slowmode field in channel settings, BANLIST panel, ROLE_SET in an
    owner-facing account panel. Framework-free grammar in @qord/protocol,
    node-tested.

## Non-functional requirements

-   Envelope-only preserved: enforcement lives at permission gates, never
    payload inspection; no content scanning, ever.
-   Everything DB-backed so clustering inherits moderation for free; kick
    targets the room's homing node (rooms are pinned).
-   Framework-free + node-tested: verb builders/parsers, moderation-gate
    decision logic (can X moderate Y given roles); xUnit loopbacks over
    real sockets.
-   Existing behavior intact: rooms without slowmode and without any mod
    action behave exactly as today.

## Gate (acceptance criteria)

1.  Suites green: `npm run selftest`, `pnpm -r build`,
    `dotnet test server/Qord.slnx`, new node suites.
2.  Loopback xUnit: kick removes membership + relays; ban blocks
    AUTH/JOIN/CLAIM (including the mint-then-claim path); timed expiry
    honored lazily; mute blocks PUBLISH and tears down a live publish;
    MSGDEL tombstones **and FTS search no longer returns the row**;
    slowmode throttles with ERR; moderator can kick/mute/delete but NOT
    mint invites or change settings; member gets ERR for everything.
3.  Live gate (extends `tools/gate`, node clients): moderator + target +
    bystander — real kick/ban/mute/MSGDEL round trip against a running SFU,
    verifying relays and re-entry refusal.
4.  Docs: PROTOCOL.md (all new verbs/lines), README moderation section
    (roles incl. ROLE_SET, timed actions, documented anonymous limit and
    no-scan stance).
5.  Owner-run visual pass: context menus, tombstones, slowmode field,
    BANLIST panel.

## Out of scope

Purge/bulk delete; room lifecycle (create/delete/archive); audit log;
`allow_anonymous` + discoverable rooms; recording takedown; account disable
(server-wide ban); anonymous-name bans; cross-server moderation or shared
blocklists; appeal workflows.
