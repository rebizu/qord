# Plan: Editor Tools — Ergonomics, History, Clip Sources, Fades & Crossfade

Track: editor-tools_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Interaction core — scrub, shortcuts, snapping [checkpoint: b19103f]

- [x] Task: Scrub/seek on ruler + timeline background (pointer down/drag
  maps x → playhead); keyboard shortcuts (Space, S, Delete, ←/→ frame
  nudge, Home) ignored in text inputs; magnetic snapping to playhead /
  neighbour edges / second marks with a px threshold + magnet toggle
- [x] Task: Live verification of all three against the scratch server
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: History + zoom [checkpoint: pending]

- [ ] Task: Undo/redo — EDL snapshots around every mutation, Ctrl+Z /
  Ctrl+Y + toolbar buttons, capped history, playback rebuilt after steps
- [ ] Task: Timeline zoom — stepped levels + fit, horizontal scroll,
  ruler ticks adapt to scale, blocks/playhead position in scaled px
- [ ] Task: Live verification (undo across split/delete, zoomed precision)
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Clips as sources (spec debt) [checkpoint: pending]

- [ ] Task: Picker lists each recording's clips (listClips over the
  existing endpoint); clip sources probe/decode through the sessionless
  share-bytes endpoint and place/trim/play like recordings
- [ ] Task: Live verification: a cut clip places and plays from the picker
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Fades + crossfade (EDL v2, TDD) [checkpoint: pending]

- [ ] Task: Node tests first — @qord/editor: fade bounds, declared
  transition-overlap accepted / undeclared rejected, active-segment math
  through a crossfade window, crossfadeAlpha helper
- [ ] Task: Implement EDL v2 fields (fadeInUs/fadeOutUs/transition) +
  playback blending (painter alpha, audio gain ramps) + selected-segment
  fade/crossfade controls
- [ ] Task: Live verification: crossfade composition blends mid-window
  (pixel sampling), fades read as ramps
- [ ] Task: Phase Verification & Checkpoint — full battery, stop for review
