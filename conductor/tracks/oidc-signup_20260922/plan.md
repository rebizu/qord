# Plan: Google Signup — Opt-in OIDC Auth Provider

Track: `oidc-signup_20260922` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Depends on
`users-invites_20260922`.

## Phase 1: OIDC foundation — config + identities store (C#) [checkpoint: b51c4c5]

- [x] Task: Write failing xUnit tests — `Auth:Oidc` config binding
  (disabled by default; missing/invalid config → provider off, no crash);
  identities store: link + resolve by (provider, provider_uid), uniqueness
  enforced, multi-link per account; `users.email` nullable column + verified
  email lookup; session issuance shared with track 1 session store (9745074)
- [x] Task: Implement config binding + schema (`identities` table, `email`
  column) + Dapper stores to green (b51c4c5)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: HTTP endpoints — methods, login, callback (C#, stub IdP) [checkpoint: 33f3d3e]

- [x] Task: Write failing xUnit tests against a stub OIDC provider —
  `/auth/methods` empty when disabled, lists provider when enabled; login
  redirect carries `state`+`nonce`; callback validates both, requires
  `email_verified`, resolves account (known identity → sign in; matching
  verified email → link; else member account `name#discrim` + link); issues
  standard session; repeat login → same account; secret never in responses
  (f00ce51)
- [x] Task: Implement `/auth/methods`, `/auth/oidc/login`,
  `/auth/oidc/callback` (generic OIDC handler) to green (33f3d3e)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client, Google preset docs, gate [checkpoint: de7b4e1]

- [x] Task: Failing tests for the framework-free auth-methods module
  (discovery of enabled providers, callback session capture) (2e56c35)
- [x] Task: Login screen — "Sign in with …" button from advertised methods;
  callback page stores session; disabled default leaves UI unchanged
  (7d827c8)
- [x] Task: Docs — README Google preset (console setup → config snippet),
  real-Google manual checklist (tunnel/local-HTTPS noted) (de7b4e1)
- [x] Task: Gate verification — criteria 1–5 from spec.md incl.
  disabled-by-default intactness; all suites green. 1 (off-by-default
  intactness) = MethodsAreEmptyWhenOidcIsDisabled + empty-list UI rule +
  full prior suite green; 2 = FullFlowCreatesMemberAccountAndLiveSession
  + RepeatLoginResolvesTheSameAccount; 3 = VerifiedEmailMatchingUserLinks-
  InsteadOfCreating; 4 = README.md (de7b4e1); 5 = battery green:
  pnpm -r build 0 errors, npm run selftest GREEN, dotnet 131/131,
  protocol node suites 83 checks green (real-Google live pass remains
  owner-run per the README checklist)
- [x] Task: Phase Verification & Checkpoint — OIDC signup gate, stop for
  review

## Phase: Review Fixes

- [x] Task: Apply review suggestions (48f335f)
