# Plan: Message Editing

Track: `message-editing_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Wire lands as golden fixture + BOTH sides +
docs/PROTOCOL.md in ONE commit.

## Phase 1: Storage — edits (C#, TDD, provider parity) [checkpoint: 3e09775]

- [x] Task: Write failing xUnit tests — edited_ms additive column migrates
  idempotently (user_version / schema_migrations); EditAsync updates text +
  stamps edited_ms ONLY for the author on a non-tombstoned row in the
  room; non-author/moderator/bot/anonymous/tombstone refusals surface at
  the store seam; the FTS UPDATE trigger reindexes (SQLite: SEARCH returns
  new text post-edit) [3e09775]
- [x] Task: Implement on SQLite to green; mirror Postgres + MySQL
  (tsvector / FULLTEXT rewrite paths) + parity suites [3e09775]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs + protocol (dual contract, one commit) [checkpoint: bec2dc1]

- [x] Task: Write failing tests — golden transcript fixture (MSGEDIT /
  MSGEDITED / edited replay) executed by BOTH sides; loopback: OK precedes
  broadcast, author receives own copy, ERR matrix (non-author incl.
  moderator, bot RequireNotBot, anonymous, tombstone, foreign room,
  RequireArg/empty text), slowmode NOT consulted [01845f2]
- [x] Task: Implement the verb + additive MSG edited_ms replay in
  SfuVerbs/WebSocketSession; extend @qord/protocol (builder +
  parseServerLine + apply-to-list reducer) — TS green SAME commit;
  docs/PROTOCOL.md same commit [bec2dc1]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client [checkpoint: 905911a]

- [x] Task: Chat.svelte — Edit on own messages (inline textarea, Enter/Esc),
  MSGEDITED applies live, "edited" suffix from live + replayed edited_ms;
  node tests for the reducer path
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close [checkpoint: e19ea6b]

- [x] Task: Live gate (tools/gate): edit round trip across two members,
  refusal matrix incl. moderator-cannot-edit-others, search-honesty check,
  reload replay; full battery: `npm run selftest`,
  `dotnet test server/Qord.slnx`, `pnpm -r build` green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
