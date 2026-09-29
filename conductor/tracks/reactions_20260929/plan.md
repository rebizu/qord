# Plan: Message Reactions

Track: `reactions_20260929` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative. Wire grammar changes land as
golden fixture + BOTH sides in ONE commit.

## Phase 1: Storage — reactions table + store (C#, TDD) [checkpoint: b777945]

- [x] Task: Write failing xUnit tests — `reactions` table migrates
  idempotently on existing DBs; react upsert honours
  UNIQUE(message_id, user_id, emoji) with the race surfacing as a conflict
  (never an exception); unreact removes; per-message aggregates return
  emoji → count + bounded reactor names (≤ 10); MSGDEL cascade removes the
  message's reactions; user 0 refused at the store seam (00386e4)
- [x] Task: Implement `reactions` schema + `SqliteReactionStore` to green (b777945);
  wire the cascade into the chat-store delete path
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Verbs + enforcement + protocol (dual contract, one commit) [checkpoint: 3176124]

- [x] Task: Write failing tests — golden transcript fixture extended with (b6415bc)
  REACT / UNREACT / REACTED / UNREACTED / REACTIONS, executed by BOTH
  @qord/protocol and Qord.Sfu.Tests; loopback xUnit: claimed member reacts
  → OK + REACTED broadcast (count, name, user); re-react idempotent OK;
  UNREACT → UNREACTED with the decremented count, unreact on a missing
  pair idempotent OK; anonymous session ERR; bot voice-only ERR
  (RequireNotBot); non-member ERR; foreign room ERR; unknown msg ERR;
  history replay REACTIONS lines after the MSG backfill (bounded names);
  MSGDEL removes the reactions. Slowmode decision: reactions are NOT
  slowmode-coupled — the palette bounds the spam surface
- [x] Task: Implement verbs + enforcement + broadcasts in
  SfuVerbs/WebSocketSession; extend @qord/protocol (builders +
  parseServerLine + reaction-state helper) — TS tests green in the SAME
  commit (drift gate) (3176124)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Client — palette + chips [checkpoint: bb62098]

- [x] Task: Reaction state module (framework-free, node-tested in
  @qord/protocol): aggregate-map reducer applying REACTED / UNREACTED /
  REACTIONS lines keyed by wire msg id, own-reaction marker by user id,
  history-ordering safe
- [x] Task: Chat.svelte — hover quick palette (👍 ❤️ 😂 😮 😢 🎉) with
  toggle react/unreact, count chips with reactor-name tooltips, own
  highlight, tombstones render neither palette nor chips
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close [checkpoint: 2376875]

- [x] Task: Live gate — tools/gate reactions round trip vs a real SFU (two
  claimed members: counts converge live, hover names present, reload
  replays aggregates, ERR matrix incl. bot + anonymous, tombstone clears
  chips); full battery: `npm run selftest`, `dotnet test server/Qord.slnx`,
  protocol suites, `pnpm -r build` green (2376875 — REACTIONS GATE
  GREEN 17 checks; selftest GREEN; dotnet 281/281; protocol 10/10
  suites; pnpm -r build clean; live visual pass in Phase 3)
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [x] Task: Apply review suggestions 5342581
