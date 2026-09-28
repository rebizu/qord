# Spec: Federation Phase 1 — Multi-Server Client + Federation Basics

Track: `federation-client_20260928` · Type: Feature · Depends on:
`users-invites_20260922`, `oidc-signup_20260922`, `native-ga_20260923` ·
Status basis: owner-approved design conversation 2026-09-28

## Overview

Turns the client from "the app of one server" into a **user agent holding N
servers**: a list of `(origin → manifest, session, identity)`, with a switcher
UI. Cross-server access rides the existing invite mechanism — **the admin
forms the contract (mints the invite), the user forms the edge (holds the
session)** — with zero server-to-server protocol. Two deployments are "linked"
only in the sense that invites work and any qord page may call the API
(wildcard CORS on token-bearing endpoints). This is deliberately *not* the
handoff §v0.3 deferred "SFU federation" (no S2S anything); it delivers
"linked servers" at invite granularity.

## Functional requirements

1.  **Server list & per-origin state (client core)** — `qord.servers` store:
    `{origin, name, icon?, session}` per deployment; **invariant: a token for
    origin X is only ever sent to X** (per-connection fetch/socket
    factories). All per-room client state namespaced `qord.<origin>.*`;
    one-time migration moves legacy `qord.session` under its issuing origin
    (web: `location.origin`; native: saved server URL). v1 UI = one live
    connection at a time (switcher); stored sessions persist.
2.  **Invite links** — convention `https://<host>/join/<token>`; bare
    `inv_`/`tok_` paste still accepted. Framework-free link parser in
    @qord/protocol (absolute URL or bare token → origin + token),
    node-tested. Admin invite panel gains "copy link" (current origin +
    token).
3.  **Server-side endpoints (C#)** — `GET /.well-known/qord.json` manifest
    (`{server:"qord", name, description?, icon?}`, always mapped);
    `GET /join/<token>` static deep-link page (no auth, renders manifest
    name/icon, hands off to the web app); **CORS
    `Access-Control-Allow-Origin: *`** (+ preflight) on token-bearing API
    endpoints (`/auth/methods`, recordings, clips, edits, bots). Consistent
    with the bearer-token/possession model — no cookies, nothing ambient to
    leak.
4.  **Foreign join flow (client)** — foreign origin detected → dialog
    fetching manifest + `/auth/methods` in parallel, showing server
    name/icon + room. **Claim path:** connect target WS, `AUTH inv_`,
    `CLAIM name=<prefilled from active identity>` (editable), store `ses_`
    under target origin. **OIDC path** (target advertises providers): popup
    → target `/auth/oidc/login` carrying the opener origin (bound into
    handshake state) → callback → complete.html **popup mode**: explicit
    consent click "Return session to \<origin\>?" → `postMessage {session}`
    with the *exact* opener origin as targetOrigin (never `*`). Home page
    accepts only messages from the expected origin, stores the session under
    it.
5.  **Native shell** — `qord-shell.json` becomes a server list (switcher
    parity); connect screen accepts pasted join URL/bare token; **OS
    protocol handler** `qord://join/<token>`
    (`setAsDefaultProtocolClient` + single-instance lock, `second-instance`
    routes the URL; electron-builder `protocols` for AppImage/deb/nsis).
6.  **`HOME`-tolerant seam (clustering prep)** — client `ServerConnection`
    treats `HOME room= node=<url>` as *relocate WS*: reconnect to node,
    re-AUTH, re-JOIN. No server emits it yet; documented in PROTOCOL.md as
    **reserved** (server side + golden fixture land with the clustering
    track — noted deviation from the both-sides-in-one-commit rule,
    intentional and documented).
7.  **Docs** — PROTOCOL.md (reserved HOME, manifest, `/join`, CORS posture);
    README "Linking two servers" walkthrough (mint → share URL → join);
    wildcard-CORS note for operators.

## Non-functional requirements

-   Framework-free + node-tested: link parser, server-list store, origin
    migration, manifest fetcher, popup message validation (synthetic
    `MessageEvent` tests).
-   No code path sends a session to a non-issuing origin; OIDC popup leaks
    nothing without a user click and an exact-origin target.
-   Fresh profile single-server UX unchanged end-to-end (connect → login →
    join identical to today).
-   Readability directive: server/connection logic in its own focused
    modules — no monolith growth in existing client files.

## Gate (acceptance criteria)

1.  Suites green: `npm run selftest`, `pnpm -r build`,
    `dotnet test server/Qord.slnx`, plus new node suites.
2.  Two-server live gate (node, extends `tools/gate`): two SFU instances,
    fresh DBs; claim on A, mint invite on B, parse join URL, claim on B with
    prefilled name — names match, sessions stored origin-scoped. (Browser UI
    pass = owner-run screenshots: switcher, foreign-join dialog.)
3.  CORS verified: cross-origin `Origin:`-header checks + preflight OPTIONS
    against manifest/methods/recordings.
4.  OIDC popup: stub-IdP xUnit for the popup flag + origin binding;
    client-side tests reject wrong-origin messages; consent click required
    (synthetic DOM test).
5.  Native: CDP paste-join gate (connect screen → joined second server);
    protocol-handler registration verified on Linux, documented per-OS
    (mac/win owner-run stretch).
6.  Migration: legacy `qord.session` moved losslessly on first run.

## Out of scope

Merged sidebar (N simultaneous live connections); discoverable rooms/open
JOIN + kick/ban; standing grants; bridges/attestation/S2S peering; cluster
homing (`HOME` emission); avatar/profile sync beyond OIDC claims; mobile.
