# Spec: Users & Invites — Persistent Accounts, Sessions, Invite Lifecycle, Basic Roles

Track: `users-invites_20260922` · Type: Feature · Status basis: owner-approved 2026-09-22

## Overview

M0's auth is a bare room token typed into a login box; identity is a display-name
string on the wire; nothing survives a re-login and only the operator can mint
tokens, implicitly. This track adds the identity layer the product needs before
self-host kit and VOD: **accounts** (display name + discriminator, `name#1234`),
**persistent session tokens** (multi-device, restart-proof), **managed invites**
(use-count, expiry, revoke), **owner/admin/member roles**, and a **startup
bootstrap token** so the operator claims the owner account with zero config.
The users/sessions core is deliberately provider-agnostic: a follow-up track
adds Google OIDC signup as an additional, config-gated auth path linking into
these same accounts.

## Functional requirements

1.  **Accounts** — SQLite `users` table (id, name, discriminator, role,
    created). Signup via invite: pick a display name, server auto-assigns a
    4-digit discriminator unique per name (rerollable at signup). Uniqueness =
    (name, discriminator) pair.
2.  **Auth flow** — `AUTH` carries either an **invite token** (first login →
    account claim + session issued) or a **session token** (`ses_…`, stored in
    localStorage; multiple devices = multiple sessions; survives restarts).
    Server replies carry the resolved identity.
3.  **Identity on the wire** — member list, chat history, presence, and JOIN
    broadcasts identify users as account id + `name#discriminator`; new chat
    rows store the sender's user id (history replay stays attributable).
4.  **Invite lifecycle (admin)** — `invites` table (token, room, max_uses,
    uses, expires_ms, created_by, revoked). Admin verbs: mint (single- or
    multi-use, optional expiry), list, revoke. Validation rejects exhausted,
    expired, or revoked invites; single-use burns on successful claim.
5.  **Roles** — `owner | admin | member` on the user row. Admin = invite
    management only; members attempting admin verbs get ERR, never a session
    abort. Owner = the bootstrap account (same powers as admin).
6.  **Bootstrap** — a fresh database prints a one-shot bootstrap token at
    startup; redeeming it creates the **owner** account and burns the token.
7.  **Back-compat** — pre-existing room tokens remain valid as unlimited-use
    legacy invites (existing rooms don't lock out their members).
8.  **Protocol contract** — new/changed control verbs land in `packages/protocol`
    (TS) and `server/` (C#) **plus the golden transcript fixtures in the same
    commit** (repo non-negotiable #4).
9.  **Client** — login screen: enter invite → inline signup (name +
    discriminator reroll); returning users auto-auth via stored session;
    logout (current device). Admin invite panel (mint/list/revoke) visible to
    admin/owner only.

## Non-functional requirements

-   Tokens (invite, session, bootstrap) generated with a crypto RNG; session
    and bootstrap tokens stored **hashed** (SHA-256) so a DB leak doesn't grant
    access.
-   Auth failures are ERRs on the control line, never session aborts (M2
    precedent).

## Gate (acceptance criteria)

1.  Two fresh browsers claim invites → distinct accounts (`a#1234`, `b#5678`);
    each sees the other in the member list; chat attributes correctly.
2.  Server restart → both browsers reconnect on session tokens with no
    re-entry; attribution intact.
3.  Single-use invite rejects a second claim; expired and revoked invites
    reject; multi-use honors its count.
4.  Member's admin-verb attempt → ERR; admin's → success.
5.  Fresh instance: bootstrap token redeems once → owner; second redemption
    fails.
6.  Legacy room tokens still grant room access.
7.  Suites green: `dotnet test server/Qord.slnx`, `npm run selftest`,
    `pnpm -r build`, golden transcript fixtures pass on both sides.

## Out of scope

Kick/ban; per-channel permissions; room create/delete; the community/server
concept (rooms remain the unit); Google OIDC signup (next track); email/SMTP
and passwords; avatars; profile rename after signup; remote session management
(logout-all); rate limiting.
