# Plan: Settings Screen + Quick Switcher

Track: `settings-screen_20261005` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Client-only; zero wire change.

## Phase 1: Core modules (TDD, @qord/protocol, node-tested) [checkpoint: ef80825]

- [x] Task: Write failing node tests — fuzzyMatch (subsequence, scoring:
  contiguous > gapped, earlier > later, stable ties); keybind store
  (round trip via injected store, collision flag, scoped-origin keying) [ef80825]
- [x] Task: Implement fuzzyMatch + keybind store to green [ef80825]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Settings surface [checkpoint: 7c241eb]

- [x] Task: Settings modal (Esc-closable, calm styling) — voice/video
  pickers relocated (single source of truth), keybind rebind UI, network
  section (survival mirror + default rung pin via RungOverride seam +
  loss-simulator doc link), about section (manifest identity, version,
  identity, logout/leave) [7c241eb]
- [x] Task: Survival toggle single-state invariant across panel + settings
  (one scoped key, both re-render); text-input guard for chords [7c241eb]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Quick switcher [checkpoint: 0d34a23]

- [x] Task: Ctrl+K overlay over CHANNELS (group headers, ↑↓/Enter/Esc,
  switch via the existing per-channel fresh-connection path), sidebar
  affordance; ChordK does not fire while composing (existing guard
  pattern) [0d34a23]
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Gate + battery + close [checkpoint: 75021c4]

- [x] Task: Browser gate (CDP): rebind flow works end to end, Ctrl+K
  switch lands with fresh history, Esc closes, zero console errors; full
  battery: `npm run selftest`, `dotnet test server/Qord.slnx`,
  `pnpm -r build` green [75021c4]
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md) [75021c4]

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
