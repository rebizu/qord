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

## Phase 2: Verbs + protocol (dual contract, one commit) [checkpoint: 50d0396]

- [x] Task: Write failing tests — golden transcript fixture extended with
  HISTORY / HISTORY_DONE (full page, short page with remaining=1, empty
  page, tombstoned rows), executed by BOTH @qord/protocol and
  Qord.Sfu.Tests; loopback: OK precedes the MSG burst, terminator closes
  every reply; ERR matrix (not joined, foreign room, bot via RequireNotBot,
  missing before= via RequireArg, unknown room); limit clamp; no relay to
  other members
- [x] Task: Implement the verb in SfuVerbs/WebSocketSession + extend
  @qord/protocol (builder + parseServerLine + HISTORY_DONE helper) — TS
  tests green in the SAME commit (drift gate); docs/PROTOCOL.md section in
  the same commit (50d0396)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — load older without the jump [checkpoint: 8954027]

- [x] Task: Chat.svelte — "load older" control gated on the remaining
  flag, prepend with scroll-anchor preservation (element-relative pin in a
  rAF after the flush; the pane layout lets the list grow unbounded, so
  the scroller is often the document), pages staged until HISTORY_DONE and
  marked non-unread for the notifications tracker. In-flight amendment
  riding the track's wire commit: the AUTH backfill burst ends with the
  SAME HISTORY_DONE terminator (remaining computed from the store) — the
  client's replay window is wire-honest instead of heuristic, closing the
  hidden-resume phantom-unread class; 26 loopback test files' burst
  consumption moved through the terminator (b78979e, 8954027)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close [checkpoint: 26717f2]

- [x] Task: Live gate (extend tools/gate notifications): 65 messages in a
  real Chrome client — the resume burst covers 50, "load older" pages the
  15 behind it with the CDP scroll-pin assertion (93 → 89) and the button
  exhausting at remaining=0; full battery: `npm run selftest` GREEN,
  `dotnet test server/Qord.slnx` 397/397, protocol suites 13/13,
  `pnpm -r build` clean (26717f2)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
