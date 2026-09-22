# Plan: Users & Invites — Persistent Accounts, Sessions, Invites, Roles

Track: `users-invites_20260922` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Identity core — C# stores (users, sessions, invites) [checkpoint: c8369bf]

- [x] Task: Write failing xUnit tests — user store: create with (name,
  discriminator) uniqueness + reroll; session store: issue → resolve →
  revoke, hashed at rest, multiple sessions per user; invite store: mint
  (max_uses, expires_ms), list, revoke, claim validation rejects
  exhausted/expired/revoked, single-use burns; legacy `tok_` room tokens
  validate as unlimited-use invites (a4528c1)
- [x] Task: Implement `users`/`sessions`/`invites` tables (QordDb schema) +
  Dapper stores to green; crypto-RNG token minting, SHA-256 hashing for
  sessions/bootstrap (c8369bf)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Protocol + server — CLAIM/AUTH/INVITE verbs, roles, identity [checkpoint: aaf6fac]

- [x] Task: Write failing xUnit loopback tests — pin wire grammar with
  fixtures: `CLAIM` (invite → account + session, discriminator auto-assign +
  reroll), `AUTH` resolving session/invite/legacy/bootstrap tokens with
  identity+role reply; bootstrap burns after one redemption;
  `INVITE_MINT`/`INVITE_LIST`/`INVITE_REVOKE` admin-gated (member → ERR);
  JOINED/member list/chat replay carry user id + `name#discriminator`;
  missing/malformed args → ERR, never session abort (80f7d94)
- [x] Task: Implement control-loop changes + role enforcement to green (C#)
  (7cd6243)
- [x] Task: Extend `@qord/protocol` + golden transcript fixture (new
  builders/parsers, identity fields) — TS tests green in the same commit
  (aaf6fac)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Web client — login, signup, sessions, admin panel [checkpoint: b824cea]

- [x] Task: Failing tests for the framework-free auth-state module (session
  storage, auto-auth, claim flow) (red commit before 2e05303)
- [x] Task: Login screen — invite entry → inline signup (display name +
  discriminator reroll); returning users auto-auth from stored session;
  logout (current device) (2e05303, 3492101)
- [x] Task: Admin invites panel — mint (single/multi-use, optional expiry),
  list, revoke; UI visible to admin/owner only (3492101)
- [x] Task: Live check — two browsers claim invites, member list shows both
  identities, chat attribution correct (b824cea)
- [x] Task: Refinement — keep resolved identity when session auth lacks room
  membership (fresh-socket resume; red test + fix) (2ad54de)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + docs

- [x] Task: Gate verification — acceptance criteria 1–7 from spec.md:
  restart-resume on sessions, invite expiry/revoke/count enforcement, role
  ERRs, bootstrap one-shot, legacy tokens, all suites green. 1–6 proven by
  IdentityLoopbackTests/IdentityStoreTests plus the live two-browser pass
  (b824cea note; restart+session resume additionally verified live at the
  phase 2 checkpoint); 7 = full battery green: pnpm -r build 0 errors,
  npm run selftest GREEN, dotnet 107/107, protocol+auth node suites GREEN
- [x] Task: Docs — AGENTS.md identity/auth behavior notes, README auth
  section. Deviation: no README exists yet and the fresh-eyes self-host
  README is the M4 gate deliverable — auth docs landed in AGENTS.md
  (identity & auth notes); README deferred to M4
- [x] Task: Phase Verification & Checkpoint — Users & Invites gate, stop for
  review (d09ee02)

## Phase: Review Fixes
- [x] Task: Apply review suggestions (2bcbd4d)
