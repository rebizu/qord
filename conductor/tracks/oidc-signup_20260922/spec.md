# Spec: Google Signup — Opt-in OIDC Auth Provider (Generic, Google Preset)

Track: `oidc-signup_20260922` · Type: Feature · Depends on: `users-invites_20260922` · Status basis: owner-approved 2026-09-22

## Overview

Adds OIDC login ("Sign in with Google") as an **opt-in, config-gated** auth
path onto the identity core from Users & Invites. The handler is **generic
OIDC** (issuer / client-id / client-secret in config) with Google as the
documented, tested preset — GitHub/Keycloak/Authentik follow the same config
shape later. Invite/room tokens remain the universal fallback and the only
room-access mechanism; OIDC authenticates *identity*, nothing more.

## Functional requirements

1.  **Config** — `Auth:Oidc` section: `Enabled` (default **false**),
    `Issuer`, `ClientId`, `ClientSecret`, `Label`. Missing/invalid config →
    provider stays off with a logged warning; server never crashes on bad
    OIDC config. Google preset documented (issuer, `openid email profile`
    scopes).
2.  **Identities** — `identities` table (provider, provider_uid, email,
    user_id, created); unique (provider, provider_uid); one account may hold
    several provider links. `users` gains a nullable `email` column.
3.  **HTTP flow** — `GET /auth/methods` advertises enabled providers; the
    login screen shows "Sign in with …" only for advertised ones.
    `/auth/oidc/login` → provider → `/auth/oidc/callback` resolves the
    account: known identity → sign in; **verified email** matching an
    existing user → link + sign in; otherwise create a member account
    (name from claims, discriminator auto-assign) + link. Issues the same
    session tokens as invite claims — the WS `AUTH` path is unchanged and
    needs no new control verbs.
4.  **Room access unchanged** — OIDC sessions carry no room grant; joining a
    room still validates an invite (spec'd product rule).
5.  **Roles** — OIDC-created accounts are `member`; elevation remains out of
    scope (as in track 1).
6.  **Client** — after the callback round-trip the browser holds a stored
    session indistinguishable from an invite-claimed one; logout identical.

## Non-functional requirements

-   `state` + `nonce` on every handshake; linking requires
    `email_verified=true` (unverified claims never link or match).
-   Client secret never reaches the renderer; sessions stored hashed (track 1
    NFR carries over).
-   New endpoints are documented as part of the dual contract (TS client +
    C# server), though no WS transcript fixtures change.

## Gate (acceptance criteria)

1.  Default config (OIDC off): `/auth/methods` lists nothing, UI unchanged,
    all track-1 behavior intact.
2.  Stub-IdP xUnit: full redirect flow → member account created
    (`name#discrim`), session issued, WS `AUTH` succeeds; repeat login with
    same provider uid → same account (no duplicate).
3.  Linking: invite-claimed account with matching verified email + OIDC login
    → same account, new identity row.
4.  Google preset documented in README (console setup → config snippet) with
    a real-Google manual checklist (owner-run; tunnel/local-HTTPS documented).
5.  Suites green: `dotnet test server/Qord.slnx`, `npm run selftest`,
    `pnpm -r build`.

## Out of scope

Other-provider documentation/testing (config may work, only Google is
tested); role editing/elevation; account-unlink UI; avatar/profile import
from claims; automatic room membership; SMTP/email; account deletion.
