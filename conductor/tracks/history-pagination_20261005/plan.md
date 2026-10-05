# Plan: Chat History Pagination

Track: `history-pagination_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Wire grammar lands as golden fixture + BOTH sides +
docs/PROTOCOL.md in ONE commit.

## Phase 1: Storage — page-before query (C#, TDD, provider parity) [checkpoint: 9636b7c]

- [x] Task: Write failing xUnit tests — page-before returns strictly-older
  messages in wire order with the exact limit; short room returns all +
  remaining=0; tombstones replay as tombstones; id cursor is the stored
  MSGDEL handle (5a96ccc — red)
- [x] Task: Implement the page query on the SQLite chat store to green
- [x] Task: Mirror on Postgres + MySQL stores (alias-case / fold rules per
  the storage-providers notes); extend the env-gated parity suites
  (9636b7c; test double + parity batteries updated in the same commit)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs + protocol (dual contract, one commit)

- [ ] Task: Write failing tests — golden transcript fixture extended with
  HISTORY / HISTORY_DONE (full page, short page with remaining=1, empty
  page, tombstoned rows), executed by BOTH @qord/protocol and
  Qord.Sfu.Tests; loopback: OK precedes the MSG burst, terminator closes
  every reply; ERR matrix (not joined, foreign room, bot via RequireNotBot,
  missing before= via RequireArg, unknown room); limit clamp; no relay to
  other members
- [ ] Task: Implement the verb in SfuVerbs/WebSocketSession + extend
  @qord/protocol (builder + parseServerLine + HISTORY_DONE helper) — TS
  tests green in the SAME commit (drift gate); docs/PROTOCOL.md section in
  the same commit
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — load older without the jump

- [ ] Task: Chat.svelte — "load older" control gated on remaining=1,
  prepend with scroll-anchor preservation (viewport pinned to the
  previously-oldest message), cursor reset on channel switch, pages marked
  non-unread for the notifications tracker
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close

- [ ] Task: Live gate (extend tools/gate): seed an SFU with >100 messages,
  page through with a real member connection, CDP scroll-pin assertion,
  button exhausts; full battery: `npm run selftest`,
  `dotnet test server/Qord.slnx`, `pnpm -r build` green
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
