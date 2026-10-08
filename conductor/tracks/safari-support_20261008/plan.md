# Plan: Safari / WebKit Support Pass

Track: `safari-support_20261008` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). Best-effort track: no Safari gate exists (no Mac on
the box) — Chromium is the regression proof, findings land in a notes file
for the owner.

## Phase 1: Audit (the list IS the deliverable of this phase)

- [ ] Task: Walk the audit surface and record per-item dispositions in
  `notes/safari-findings.md`: WebCodecs Opus encode/decode availability +
  config quirks, QovStreamingDecoder/QoaDecoder portability, AudioContext
  scheduling (stereo buffers), setSinkId absence → output-picker degrade,
  getUserMedia constraint semantics (ideal vs exact) for the capture modes,
  range-served replay fetch behavior, editor pre-decode + mixdown + pan,
  PWA/manifest on iOS
- [ ] Task: Classify each item: fix-here / feature-detect / document-as-
  unsupported / owner-run (Mac required); Phase Verification & Checkpoint
  (Refer to workflow.md)

## Phase 2: Fixes + fallbacks (each with a Chromium regression guard)

- [ ] Task: Implement the fix-here and feature-detect items (no UA sniffing;
  battery + served-client boot gate stay green per fix batch)
- [ ] Task: GUIDE browser-support section created: what works, what
  degrades, what is unsupported — honest-adaptation voice; Phase
  Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Close

- [ ] Task: `safari-findings.md` finalized with the owner-run items; full
  battery green; AGENTS.md track notes; Phase Verification & Checkpoint
  (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
