# Spec: Moderation Completion — Audit, Purge, Disable, Anonymous/Discoverable

Track: `moderation-completion_20260930` · Type: Feature · Depends on:
`channel-lifecycle_20260929` (channels + audit targets) ·
Status basis: owner-approved 2026-09-30

## Overview

`moderation-core` shipped the moderation floor and deferred its second
half. This track finishes it: **every admin action becomes accountable**
(audit log), **cleanup gets teeth** (bulk purge with hard delete), **the
nuclear option exists** (account-wide disable with live revocation), and
**channels gain entry policy** (per-channel anonymous joins +
pre-sign-in discovery). Backward compatibility remains waived (no users
yet).

## Functional requirements

1.  **Audit log** — `audit_log` table: `id, actor_user, actor_name,
    action, room, target, detail, ok, created_ms`. **Every admin verb's
    outcome is recorded — success AND refusal** (kick/ban/unban/mute/
    unmute/MSGDEL/ROLE_SET/INVITE_MINT/INVITE_REVOKE/BOT_*/CHANNEL_*/
    CATEGORY_*/PURGE/ACCOUNT_*/SETTINGS_SET/ROOM_ROLE) plus lifecycle
    events (a disabled account's refused AUTH/JOIN/CLAIM). Listing:
    `AUDIT [actor=] [room=] [action=] [limit=]` → `AUDIT count=N` +
    `AUDIT_ROW …` newest-first, cap 200. Owner/admin only. One store,
    all three providers.
2.  **Bulk purge** — `PURGE room= [user=] [last=N]` — effective room
    moderation-admin (MSGDEL seam). **Hard delete** (rows gone; the
    existing triggers clean FTS + reactions); default `last=50`, cap
    500. Replies `PURGED room= count=` + room relay; live clients keep
    rendering old messages until reload (documented — ids aren't
    reliably client-known).
3.  **Account disable** — `ACCOUNT_DISABLE user= [reason=]` /
    `ACCOUNT_ENABLE user=` — owner/admin, **strictly-above-target**
    (owner untouchable, never self; admin disables admins+members but
    not the owner). Disabled = `users.disabled` flag: all sessions
    revoked (`revoked=1`), live sockets kicked server-wide (ABORT
    precedent) with media unpublished, and every entry seam refuses —
    session/bot AUTH, invite burn (before burning), CLAIM post-mint,
    JOIN. History/messages/recordings stay visible. Reply
    `ACCOUNT user= disabled=1|0`. Enforced via the fresh-read seam
    (`CurrentRole` precedent) + audit-logged.
4.  **allow_anonymous + discoverable** — two channel columns, defaults
    `allow_anonymous=1` (today's behavior), `discoverable=0`.
    `CHANNEL_UPDATE anonymous=0|1 discoverable=0|1`; the CHANNEL
    rows/broadcasts grow `anon=` + `disc=`. JOIN discipline:
    `allow_anonymous=0` refuses unauthenticated (name-only) JOINs —
    claimed members unaffected. `CHANNELS` from an **unauthenticated**
    connection lists active **discoverable** channels only → the
    browse-before-sign-in path: the login screen gains a channel
    browser; pick → join with a name (where allow_anonymous) or sign in.
5.  **Wire discipline** — golden fixture both sides + PROTOCOL.md in the
    same commit; params-first; refusals are ERRs, never aborts; audit
    writes never block the reply path (best-effort, failure-tolerant).

## Non-functional requirements

- Provider-neutral stores (`IAuditStore` + channel columns) for
  SQLite/PG/MySQL with parity tests; migrations: sqlite `user_version`
  7, server `schema_migrations` 3.
- Envelope-only untouched; anonymous posting still flows through post
  thresholds; moderation of anonymous members stays name-based.
- Client: **Audit panel** (standalone, BanList precedent: filters +
  rows), purge button in ChannelSettings/mod actions, disable/enable in
  MemberActions (owner/admin), **channel browser on the login screen**.

## Gate (acceptance criteria)

1.  Suites green: selftest, `pnpm -r build`, `dotnet test`, new node
    suites.
2.  Loopback xUnit: audit coverage (success + refusal rows for the verb
    matrix), purge counts + FTS/reactions cleanup + moderator-vs-member
    gating, disable matrix (owner/admin/target combinations, live
    revocation, every entry seam), anonymous/discoverable JOIN + listing
    from an unauthenticated socket.
3.  Parity: audit + purge + disable scenarios on Postgres and MySQL.
4.  Golden transcript + PROTOCOL.md same commit.
5.  Live gate: extends `tools/gate` `moderation` (or a new `moderation2`
    gate) — purge/disable/audit round trip.
6.  Owner-run visual pass: audit panel, purge action, login-screen
    browser.

## Out of scope

Recording takedown; appeal workflows; cross-server blocklists;
anonymous-NAME bans; age-based purges; hiding a disabled account's
history; public server directory.
