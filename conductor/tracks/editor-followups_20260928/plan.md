# Plan: Editor Interactions — canvas overlay handles, multi-line text, filmstrip styling

Track: editor-followups_20260928 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Overlay geometry core (TDD, node-first) [checkpoint: 510b426]

- [x] Task: Write failing tests (`@qord/editor`): overlayLines split,
      overlayBounds (single-line, multi-line stacking, align, rotation),
      overlayHitTest topmost-first — with an injected stub text measurer `510b426`
- [x] Task: Implement overlayLines / overlayBounds / overlayHitTest in
      `@qord/editor` (injected measurer; rotation via inverse-rotate);
      refactor the shared draw path (tools/editor drawOne) onto the same
      line math — preview stays pixel-identical for single-line — tests
      green `510b426`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Canvas handles (browser interaction, CDP-verified) [checkpoint: ea6c8ca]

- [x] Task: New `tools/editor/overlay-handles.ts`: selection state +
      click hit-test, drag (x/y clamp + commit on release), rotation
      handle, font-size handle, handle rendering in the preview loop,
      panel highlight/scroll sync, Escape deselect, Delete removes the
      selected overlay only when no segment is selected; no page.ts growth `ea6c8ca`
- [x] Task: CDP interaction check (real browser): add overlay → drag →
      rotate → resize via dispatched pointer events; assert EDL changes
      via the __qordEditor hook; screenshots reviewed before presenting `ea6c8ca`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Multi-line text end-to-end [checkpoint: c2c0f29]

- [x] Task: Panel text input → textarea persisting `\n` into ov.text
      (validation unchanged); preview pixel check: a two-line overlay
      renders two stacked lines; export rides the unchanged shared draw
      path (code-verified identical) `c2c0f29`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: Filmstrip styling + battery [checkpoint: 5fa0292]

- [x] Task: Filmstrip visual pass: rounded corners, thin border, dark
      bottom gradient under segment labels (presentation-only; decode/
      cache untouched); screenshot check `5fa0292`
- [x] Task: Full battery: `pnpm -r build`, all package tests,
      `npm run selftest`, `dotnet test`; nothing visual presented
      without a fresh screenshot `5fa0292`
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [x] Task: Apply review suggestions 241925b
