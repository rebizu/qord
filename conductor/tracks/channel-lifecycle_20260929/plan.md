# Plan: Channel Lifecycle & Administration

Track: `channel-lifecycle_20260929` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Ordered after
`reactions_20260929` (no code dependency).

## Phase 1: Channel registry — schema, store family, migration, bootstrap [checkpoint: 19bf8e0]

- [x] Task: Write failing store-contract tests — channels/categories CRUD
  (create, duplicate-name ERR, unknown-category ERR, list ordering:
  uncategorized first then categories by position, channels by position);
  rename cascade verified across messages/room_members/room_settings/
  room_roles/recordings rows; migration backfill (rooms with data in
  room_members/messages/recordings get rows; empty dbs get general +
  Lounge); archive/unarchive toggle. SQLite always-on
- [ ] Task: Implement `channels` + `channel_categories` schema and
  `IChannelStore` family — `SqliteChannelStore`, `PgChannelStore`,
  `MyChannelStore` (Dapper materialization rules per provider notes) —
  migrations (sqlite `user_version` 6; server `schema_migrations` v2),
  bootstrap defaults + backfill; parity matrices extended [19bf8e0]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Wire — listing, admin verbs, LEAVE, broadcasts, join discipline [checkpoint: 96701c9]

- [x] Task: Write failing tests — golden transcript fixture extended
  (CHANNELS/CHANNEL_ROW/CHANNEL_CREATE/CHANNEL_UPDATE/CHANNEL_ARCHIVE/
  CHANNEL_UNARCHIVE/CATEGORY_CREATE/CATEGORY_UPDATE/CATEGORY_DELETE/
  CHANNEL/LEAVE/LEFT), executed by BOTH @qord/protocol and
  Qord.Sfu.Tests; loopback matrix: admin-vs-member-vs-bot verb matrix
  exact; CHANNEL broadcast convergence; rename cascade live (members see
  the new name); archive kicks live members; JOIN unknown/archived ERRs;
  INVITE_MINT requires existing channel; LEAVE→JOIN switching on one
  socket [66619ad]
- [x] Task: Implement the verbs + relays + join discipline + INVITE_MINT
  gate in WebSocketSession/SfuApp with BOTH compositions checked; rename
  updates live RoomRegistry + sessions' RoomName; PROTOCOL.md in the same
  commit [96701c9]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — sidebar, admin panel, switching [checkpoint: 5317b59]

- [x] Task: Write failing node tests — framework-free grammar in
  @qord/protocol: builders/parsers for the new verbs/lines; channel-list
  state reducer (upsert on CHANNEL broadcast, ordering: uncategorized
  first then categories by position then channels by position, archived
  filtering for members) [landed with the Phase 2 red commit 66619ad —
  the grammar is client-side and ships with the fixture]
- [x] Task: Implement the sidebar component (categories, kind icons,
  click-to-switch, topic tooltips), admin channel panel (create/edit/
  archive + archived section, categories), voice-panel switching;
  composition wiring checked against BOTH compositions [5317b59]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Parity + live gate + docs + close [checkpoint: 6035e65]

- [x] Task: Extend and run provider parity suites (channel scenarios on
  Postgres + MySQL); live gate `tools/gate channels` (admin + member node
  clients: create → see broadcast → rename → switch → archive round trip)
  [parity batteries landed in Phase 1 and stayed green through Phases 2–3;
  gate green 15/15 checks]
- [x] Task: Docs — OPERATIONS.md/README channel-admin section; AGENTS.md
  track notes; gate verification — criteria 1–6 from spec.md; stop for
  review [6035e65]
- [ ] Task: Phase Verification & Checkpoint — channel-lifecycle gate
