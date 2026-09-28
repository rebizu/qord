# Spec: Editor Interactions — canvas overlay handles, multi-line text, filmstrip styling

Track: `editor-followups_20260928` · Type: Feature · Depends on:
`editor-polish_20260925` (EDL v3 overlays, filmstrip thumbnails,
module layout) · Status basis: owner-approved 2026-09-28

## Overview

editor-polish shipped rich text overlays (EDL v3) positioned only by
typing x/y numbers into a floating panel, single-line text only, and
bare unstyled filmstrip thumbnails. This track makes overlays directly
manipulable on the preview canvas — click to select, drag to move, a
rotation handle and a font-size handle — and teaches the ONE shared
draw path explicit multi-line text (`\n`), plus a visual pass on the
filmstrips (rounded corners, thin border, dark bottom gradient under
labels). EDL stays additive-compatible: overlay text remains a plain
string; no new required fields; the golden transcript and server are
untouched.

## Functional Requirements

1. **Geometry core** (`@qord/editor`, node-tested, framework-free):
   `overlayLines(text)` splits on `\n`; `overlayBounds(ov, width,
   height, us, measure)` returns the axis-aligned bounds of the drawn
   text (multi-line stacking at 1.2× font, align-aware, rotation-aware
   via inverse rotation of the anchor frame); `overlayHitTest(overlays,
   px, py, width, height, us, measure)` returns the TOPMOST overlay at
   a point or null. The text measurer is injected (`(line, fontPx,
   fontFamily) => width`) so node tests run without a canvas; the
   browser passes `ctx.measureText`-backed measurer.
2. **One draw path**: the shared `drawOverlays` (preview frame loop AND
   export compositor) renders multi-line text by drawing
   `overlayLines` stacked at 1.2× font around the anchor, per-line
   align — preview and export stay pixel-identical.
3. **Canvas handles** (new `tools/editor/overlay-handles.ts`; no
   page.ts growth):
   - Click on an overlay selects it (topmost-first); the panel
     highlights and scrolls to the selected overlay's row.
   - Drag moves the anchor (x/y viewport fractions, clamped to [0,1]);
     history commits on release, live preview during drag.
   - Rotation handle (offset from the anchor when selected): drag sets
     `rotation` in degrees.
   - Font-size handle (corner of the bounds): drag sets `fontSize`
     (clamped ≥ 4 px at the 360p reference).
   - Handles render on the preview stage only while an overlay is
     selected; Escape deselects; Delete/Backspace removes the selected
     overlay only when no timeline segment is selected (existing
     segment delete keeps priority).
   - Pointer events on the stage canvas only — timeline scrub/drag
     handlers are untouched.
4. **Multi-line panel editing**: the panel's text input becomes a
   textarea; `\n` persists into `ov.text` (plain string — EDL v3
   additive-compatible, validation unchanged: non-empty).
5. **Filmstrip styling**: video segment blocks get rounded corners, a
   thin border, and a dark bottom gradient under the segment label.
   Decode/cache logic in thumbnails.ts is untouched; styling is
   presentation-only (CSS/paint on the block).
6. **Self-verification before presentation**: a CDP-driven interaction
   check (real browser) exercises add → drag → rotate → resize via
   dispatched pointer events and asserts the EDL changed; multi-line
   renders two stacked lines (pixel rows check on the preview); filmstrip
   styling is confirmed by screenshot — nothing visual is presented to
   the owner unverified.

## Non-Functional Requirements

- `@qord/editor` stays framework-free and byte-blind (injected
  measurer; no canvas/DOM imports).
- One overlay draw path — preview == export, unchanged invariant.
- EDL v3 additive-compatible: old EDLs (single-line, no new fields)
  validate and render identically.
- Standing modularization rule: interaction logic lives in its own
  module; page.ts does not grow.
- Full battery stays green (`pnpm -r build`, all package tests,
  `npm run selftest`, `dotnet test`).

## Acceptance Criteria

1. `@qord/editor` tests: overlayLines/bounds/hit-test cover single-
   line, multi-line, align, and rotated cases with a stub measurer;
   topmost-first selection verified.
2. Browser (CDP): drag changes x/y, rotate handle changes `rotation`,
   size handle changes `fontSize`, click-select syncs the panel,
   Escape deselects, Delete removes the selected overlay when no
   segment is selected.
3. Multi-line: a two-line overlay renders two stacked lines in the
   preview; export rides the same shared draw path.
4. Filmstrips show rounded corners + border + label gradient in a
   screenshot; decode/cache behavior unchanged.
5. Full battery green.

## Out of Scope

- Auto-wrap / width-bounded text boxes.
- Snapping guides or alignment helpers for overlays.
- Font family picker, overlay z-order UI, per-overlay opacity.
- Touch/small-screen interaction.
- Any server, wire, or golden-transcript change.
