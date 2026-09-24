# Plan: Editor Export — Render a Timeline to One Shareable .qov

Track: editor-export_20260924 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Render core (TDD) [checkpoint: d6f9ac5]

- [x] Task: Node tests first — renderPlan frame count + layer alphas
  (fades × crossfade) + source-position mapping; audioMixdown sample
  placements with trims; stream assembly END marker
- [x] Task: Implement export core in @qord/editor to green
- [x] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Browser driver + gate [checkpoint: 3054ba8]

- [x] Task: Export driver in the editor page — decode → composite →
  QovEncoder video path; PCM mixdown → QOA audio path; header + chunks +
  END assembly; progress + download; wired to an "export" toolbar button
- [x] Task: Gate — live export of the two-lane edit; node-side decode of
  the downloaded .qov (frames, duration, audio); full battery
- [x] Task: Phase Verification & Checkpoint — stop for review
