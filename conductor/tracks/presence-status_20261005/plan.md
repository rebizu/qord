# Plan: Presence Status

Track: `presence-status_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Wire lands as golden fixture + BOTH sides +
docs/PROTOCOL.md in ONE commit.

## Phase 0: Owner decision gate

- [ ] Task: Owner confirms implement-minimal vs scope-out (spec Phase 0);
  if scope-out, convert remaining phases to a docs task and close
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 1: Presence registry + verbs (C#, TDD, dual contract) [checkpoint: b88e825]

- [x] Task: Write failing tests — golden transcript fixture (ROSTER /
  ROSTER_SET / ROSTER_ROW; renamed pre-implementation — PRESENCE collides
  with M1 voice state) executed by BOTH @qord/protocol and Qord.Sfu.Tests;
  loopback: listing, account-level edges (first-open/last-close), away
  transitions, anonymous invisible, subscription opt-in (the ROSTER request
  subscribes the session — transitions stream only to subscribers, keeping
  non-presence clients' line streams clean), triggerer excluded from its
  own transition broadcast, bot=1 flag, ERR matrix (bad state=)
- [x] Task: Implement the in-memory per-node PresenceRegistry + verbs in
  SfuVerbs/WebSocketSession (AUTH hook + disconnect hook); extend
  @qord/protocol (Verbs.roster/rosterSet + parseServerLine + RosterState
  reducer) — TS green in the SAME commit; docs/PROTOCOL.md same commit
  (docs updated below in Phase 3's commit)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client roster + idle [checkpoint: cdeb252]

- [x] Task: Presence reducer (node-tested: upsert/remove/hydrate) +
  Chat sidebar online roster with away styling (solid/hollow dots, [bot]
  tags; per-room list relabels 'in this room'); visibilitychange idle timer
  (hidden ≥ 5 min → away, visible → online; armed only for tabs older than
  a minute). Manual toggle deferred to the settings track (the idle path
  covers the promise)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate + battery + close [checkpoint: 00cf22e]

- [x] Task: Live gate `pnpm --filter @qord/gate roster` (real SFU + real
  Chrome): roster hydration, carol's live online transition, away dot via
  ROSTER_SET, removal on disconnect, zero console errors; PROTOCOL.md
  ROSTER section landed with the gate (docs-in-same-commit as the wire,
  deferred one phase per the plan note); full battery: selftest GREEN,
  dotnet 409/409, protocol 16/16, `pnpm -r build` clean
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
