# Plan: Clustering — Multi-Node qord via HOME Sharding

Track: `clustering_20260930` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Ordered after
`moderation-completion_20260930`.

## Phase 1: Cluster state — nodes, ownership, outbox (store layer) [checkpoint: 81dce29]

- [x] Task: Write failing store tests — `IClusterStore` family:
  node heartbeat (upsert), claim arbitration (INSERT unique-room race →
  loser reads winner), heartbeat refresh, expiry + re-claim, release on
  last leave; `registry_events` outbox append + fetch-since-cursor.
  SQLite skips (single-node) — parity on Postgres + MySQL
  [81dce29]
- [x] Task: Implement `cluster_nodes` + `room_owners` + `registry_events`
  schema (server providers only) + `IClusterStore` family;
  `QORD_NODE_ID` config activation rules (sqlite + node id = startup ERR;
  no node id = single-node no-op) [81dce29]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: HOME emission — ownership lifecycle in the session loop [checkpoint: e8d9466]

- [x] Task: Write failing tests — loopback: unowned room → claim + OK;
  foreign-owned room → `HOME room= node=<owner url>` and NO join; claim
  race loser HOMEs; last leave releases; heartbeat refreshes; expired
  claim re-homes. Node-id-less composition unchanged (no HOME ever)
  [e8d9466]
- [x] Task: Implement the JOIN ownership gate + HOME emission + claim
  release on leave/disconnect + heartbeat timer + expiry sweep
  (Program-scoped timers, never tests); SfuLines.Home + TS parser
  verification (already implemented client-side); golden + PROTOCOL.md
  (un-reserve HOME) same commit [e8d9466]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Registry outbox sync — cross-node channel convergence [checkpoint: 5840bd7]

- [x] Task: Write failing tests — a mutation writes exactly one outbox
  row (same transaction); polling since cursor replays each event once;
  replay fires the local CHANNEL broadcasts; rename/archive replay
  applies live-room effects on the owning node (registry rename,
  archive-kick) [5840bd7]
- [x] Task: Implement the outbox writer (same-transaction) + per-node
  poll timer (~1s) + replay → local broadcast/apply pipeline; wire into
  every channel/category mutation [5840bd7]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Cluster gate + deploy + docs + close [checkpoint: bd82031]

- [x] Task: Live gate `tools/gate cluster` — TWO real SFU processes on
  ONE shared Postgres: join on A → HOME → relocate to B; chat + presence
  live on B; channel create via A visible on B within ~2s; rename on A
  moves B's live room; audit visible from both; kill/restart B's node
  loses nothing shared [bd82031]
- [x] Task: Deploy + docs — compose example with two nodes + QORD_NODE_ID/
  QORD_PUBLIC_URL wiring; OPERATIONS.md cluster section (failure model,
  recordings shared-mount guidance, single-node vs cluster decision
  table); README pointer; AGENTS.md track notes; gate verification —
  criteria 1–6 from spec.md; stop for review [3a5bb03]
- [ ] Task: Phase Verification & Checkpoint — clustering gate

## Phase: Review Fixes

- [x] Task: Apply review suggestions [ed95d1a + a3901a8: FakeClusterStore.RegistryHead missed by the Phase 3 commit]
