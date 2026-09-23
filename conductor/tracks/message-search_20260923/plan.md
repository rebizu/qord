# Plan: Message Search — Per-Room Full-Text Search

Track: message-search_20260923 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: FTS index + search store (C#, TDD) [checkpoint: a14cbb0]

- [x] Task: Write failing xUnit tests — `messages_fts` schema (external-
  content FTS5 over messages(text), AFTER INSERT trigger, idempotent
  rebuild backfill of pre-existing rows) + `SqliteChatStore.Search(room,
  query, limit)`: best-first ordering, per-room isolation, limit clamped
  to 50, phrase-fallback on FTS5 syntax errors
- [x] Task: Implement `messages_fts` schema + Search to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: SEARCH verb + protocol (dual contract, one commit) [checkpoint: e70b71b]

- [x] Task: Write failing xUnit loopback tests — member search round-trip
  (`SEARCHED count=N` + ranked `SEARCH_ROW`s), non-member → ERR, empty
  q → ERR, limit clamped, malformed args → ERR never abort
- [x] Task: Implement `SEARCH`/`SEARCHED`/`SEARCH_ROW` in SfuVerbs +
  WebSocketSession; extend @qord/protocol (`Verbs.search`, `searched`/
  `searchRow` events) + golden fixture — TS tests green in the SAME
  commit (drift gate)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Web client — header search box + results panel [checkpoint: 62e6a2d]

- [x] Task: Search input in the main-pane header, Enter to run, inline
  results panel (sender / timestamp / text rows), close + ESC to clear;
  no jump-to-message. (Parsing is node-covered by Phase 2.)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate [checkpoint: 62e6a2d]

- [x] Task: Gate verification — acceptance criteria 1–5 from spec.md:
  store ranking / isolation / clamping / rebuild, loopback ERR matrix,
  golden dual contract, client panel behavior, full battery (selftest,
  dotnet, protocol, `pnpm -r build`) + live browser pass (two rooms, no
  cross-room leaks)
- [x] Task: Phase Verification & Checkpoint — gate, stop for review
