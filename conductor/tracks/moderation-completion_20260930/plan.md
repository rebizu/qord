# Plan: Moderation Completion — Audit, Purge, Disable, Anonymous/Discoverable

Track: `moderation-completion_20260930` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Ordered after
`channel-lifecycle_20260929` (channels + audit targets).

## Phase 1: Audit log + bulk purge (server) [checkpoint: 7998364]

- [x] Task: Write failing store tests — `IAuditStore` append +
  list-with-filters (actor/room/action, newest-first, cap 200);
  `PurgeAsync(room, user?, last)` hard-deletes, returns the count, FTS
  index cleaned and reactions cascaded (existing triggers) [7998364]
- [x] Task: Implement `audit_log` schema (sqlite user_version 7 / server
  schema_migrations 3) + store family ×3; `AUDIT`/`AUDIT_ROW` +
  `PURGE`/`PURGED` verbs; audit writes at every admin verb's outcome
  (best-effort, never blocking the reply) [7998364]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Account disable (server) [checkpoint: d5bc1f5]

- [x] Task: Write failing tests — disable authority matrix (owner
  disables anyone-but-self; admin disables admins+members, NOT the
  owner; member ERR), live revocation (sessions revoked, socket kicked
  with ABORT, media unpublished), every entry seam refuses (ses/bot
  AUTH, invite burn BEFORE burning, CLAIM post-mint, JOIN), history
  stays visible [66619ad-shape red: AccountDisableLoopbackTests]
- [x] Task: Implement `users.disabled` column (migration) +
  `ACCOUNT_DISABLE/ENABLE` verbs + `ACCOUNT` reply + enforcement at the
  fresh-read seams [d5bc1f5]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: allow_anonymous + discoverable (server + client) [checkpoint: PH3]

- [x] Task: Write failing tests — fixture growth (`anon=`/`disc=` row
  fields, verb args) both sides; loopback: anonymous JOIN refused on
  locked channels, claimed members unaffected, unauthenticated CHANNELS
  sees discoverable-only, authenticated sees everything as before [eb2cf59]
- [x] Task: Implement channel columns (migration) + JOIN discipline +
  listing filtering + CHANNEL_UPDATE flags; client: login-screen channel
  browser + sidebar admin flag controls [aeb4892]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Client panels + gate + docs + close

- [ ] Task: Client — Audit panel (BanList precedent: filters + rows),
  purge action in the mod UI, disable/enable in MemberActions
- [x] Task: Live gate (`tools/gate` moderation extension or `moderation2`):
  purge/disable/audit round trip; parity suites extended (audit + purge +
  disable on Postgres/MySQL); docs — OPERATIONS.md/README/AGENTS.md; gate
  verification — criteria 1–6 from spec.md; stop for review [68a2961]
- [ ] Task: Phase Verification & Checkpoint — moderation-completion gate
