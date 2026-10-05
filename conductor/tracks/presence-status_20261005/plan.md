# Plan: Presence Status

Track: `presence-status_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Wire lands as golden fixture + BOTH sides +
docs/PROTOCOL.md in ONE commit.

## Phase 0: Owner decision gate

- [ ] Task: Owner confirms implement-minimal vs scope-out (spec Phase 0);
  if scope-out, convert remaining phases to a docs task and close
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 1: Presence registry + verbs (C#, TDD, dual contract)

- [ ] Task: Write failing tests — golden transcript fixture (PRESENCE /
  PRESENCE_LIST / PRESENCE rows / PRESENCE_SET) executed by BOTH
  @qord/protocol and Qord.Sfu.Tests; loopback: account-level refcount
  (two sockets one row), online/offline edges only on first-open/last-close,
  away transitions broadcast, anonymous invisible, bot=1 flag,
  RequireAuthenticated gate, ERR matrix (bad state=, unauthenticated)
- [ ] Task: Implement the in-memory per-node presence registry + verbs in
  SfuVerbs/WebSocketSession (socket-close hook for the offline edge);
  extend @qord/protocol (builders + parseServerLine + reducer) — TS green
  in the SAME commit; docs/PROTOCOL.md same commit
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Client roster + idle

- [ ] Task: Presence reducer (node-tested: upsert/remove/hydrate/self) +
  ChannelSidebar online roster with away styling; visibilitychange idle
  timer (hidden ≥ 5 min → away, visible → online); manual toggle in the
  user panel
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate + battery + close

- [ ] Task: Live gate (tools/gate): two members converge, away propagates
  from a hidden tab via event-waits, restart empties + reconnect refills;
  full battery: `npm run selftest`, `dotnet test server/Qord.slnx`,
  `pnpm -r build` green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
