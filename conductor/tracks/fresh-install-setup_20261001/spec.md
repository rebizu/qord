# Spec: Fresh-install setup panel — /auth/methods hasOwner + a claim card

Track: `fresh-install-setup_20261001` · Type: Feature (small) · Depends
on: none (rides users-invites + oidc-signup seams) · Status basis:
owner-approved 2026-10-01 ("do it" — the setup-easiness proposal)

## Overview

First-run setup currently means: run the server, dig the `boot_…` token
out of container logs, figure out which of the two printed tokens is
which, and use the generic invite field correctly. This track keeps the
SECURITY PROPERTY (owner claim requires the log token — shell access =
ownership; no web-exposed first-claim wizard) but removes the
archaeology: the login screen itself detects a fresh installation and
walks the hoster through the claim.

## Functional Requirements

1. **`GET /auth/methods` gains `hasOwner`** (additive JSON field, the
   always-mapped endpoint): `false` exactly when the bootstrap token is
   still claimable (row exists, not yet redeemed) — i.e. a fresh
   installation awaiting its owner; `true` otherwise (redeemed, or no
   row — normal running servers, pre-bootstrap DBs). The existing
   `providers` array is unchanged; `hasOwner: true` responses render the
   login UI byte-for-byte as today.
2. **`IBootstrapStore.IsClaimable()`** — new store method (row exists &&
   not redeemed), implemented on SQLite, Postgres and MySQL (the
   bootstrap table exists on all three). Composed via
   `StorageFamilies.Compose` only (the composition trap rule).
3. **Login setup card**: when `hasOwner === false`, `Login.svelte` shows
   a setup panel instead of the bare invite field: name field + token
   field + a "claim owner account" action through the EXISTING CLAIM
   flow (`AuthFlow.claim(bootToken, name, 'general')` — wire and
   storage untouched), landing in `general` as `name#discrim` with the
   owner role; plus the exact command to run
   (`docker compose logs qord | grep bootstrap`) with a copy button,
   and a fallback line for non-docker hosts. Failed claim (wrong/burned
   token) shows the server's ERR inline and stays on the card.
   `hasOwner: true` (or a methods fetch failure) → today's UI,
   unchanged.
4. **Boot log labels**: the first-boot print labels the two tokens —
   `bootstrap (claim the owner account, one-shot): boot_…` and
   `token (room invite): tok_…` — and, when `QORD_PUBLIC_URL` is set, a
   `setup: open <url>` line.
5. **Native shell benefits unchanged**: the connect screen already
   probes `/auth/methods`; the additive field flows through
   `parseAuthMethods`'s payload without breaking its parser (unknown
   fields ignored — pinned by test).

## Non-Functional Requirements

- Zero wire-grammar change: the golden control-line transcript is
  untouched (HTTP + additive JSON only).
- No new auth surface: the card drives the existing CLAIM verb; no
  token is ever served over HTTP; `hasOwner` reveals only "this install
  is awaiting its owner" (same information a fresh boot log already
  gives anyone with log access — and only to people who can reach the
  server).
- `parseAuthMethods` stays node-tested (injected fetch, oidc.test.ts).
- Full battery green (`pnpm -r build`, package tests, selftest,
  `dotnet test`).

## Acceptance Criteria

1. xUnit: `/auth/methods` on a fresh DB returns `hasOwner: false`; after
   a bootstrap claim (or on a pre-bootstrap/legacy DB) `hasOwner: true`;
   payload still carries `providers`. Parity asserts for `IsClaimable`
   on PG/MySQL.
2. `@qord/protocol` node tests: `parseAuthMethods` surfaces `hasOwner`
   (default true for legacy payloads without the field).
3. CDP live pass against the packaged container: fresh boot → setup card
   renders → claim through the card → chat as owner; second visit →
   normal login UI; wrong token → inline ERR, card stays.
4. Full battery + docs (README quickstart, CHECKLIST step 2 note the
   card).

## Out of Scope

- Any web-reachable first-claim wizard (the security property stands).
- Bootstrap regeneration/re-issue (fresh DB remains the only reset).
- Native connect-screen UI changes (the additive field is enough there
  for a follow-up if wanted).
