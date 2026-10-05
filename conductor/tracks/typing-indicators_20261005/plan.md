# Plan: Typing Indicators

Track: `typing-indicators_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Wire lands as golden fixture + BOTH sides +
docs/PROTOCOL.md in ONE commit.

## Phase 1: Verbs + protocol (dual contract, one commit) [checkpoint: 74b0670]

- [x] Task: Write failing tests — golden transcript fixture (TYPING / TYPING
  relay) executed by BOTH @qord/protocol and Qord.Sfu.Tests; loopback:
  relay reaches all joined members incl. sender, token bucket ≈1/2s
  (over-bucket OK + silent), anonymous name-only relay, bot RequireNotBot
  ERR, not-joined/foreign ERR, nothing rides history backfill [eab7a7d]
- [x] Task: Implement the verb + bucket in SfuVerbs/WebSocketSession;
  extend @qord/protocol (builder + parseServerLine) — TS green SAME
  commit; docs/PROTOCOL.md same commit [74b0670]
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) [74b0670]

## Phase 2: Client [checkpoint: d21c2ff]

- [x] Task: Node-tested throttle + reducer in @qord/protocol (send ≤1/2s
  while composing; receive: add/refresh, 4s expiry, clear-on-MSG,
  self-ignore); composer indicator line with the ≥3 "several people"
  aggregate
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Gate + battery + close [checkpoint: pending]

- [x] Task: Live gate (tools/gate): two members, indicator appears/expires/
  clears-on-message, bucket drops bursts; full battery: `npm run selftest`,
  `dotnet test server/Qord.slnx`, `pnpm -r build` green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
