# Spec: Editor QoL — honest durations, hover-scrubbing, overlay finishing

Track: `editor-qol_20261001` · Type: Feature · Depends on:
`editor-share-mix_20261001` (EDL v4 — this track's overlay fields bump
to v5 additively), `editor-followups_20260928` (overlay handles, module
layout), `editor-polish_20260925` (waveforms, filmstrips, v3 overlays) ·
Status basis: owner-approved 2026-10-01

## Overview

Four quality-of-life passes over the editor, all client-side — no
server, wire, or golden-transcript change. **(1) Honest durations:**
bot-recorded audio reports inflated durations (chunk timestamps are
stream-uptime, not zero-based); probe/trim math normalizes against t0 =
the first chunk's timestamp. **(2) Hover-scrubbing:** hovering a video
segment previews frames at the pointer. **(3) Overlay finishing:** the
editor-followups deferrals — z-order UI, per-overlay opacity,
snapping/alignment guides, auto-wrap text boxes, font family picker.
**(4)** Everything rides the standing seams: framework-free node-tested
cores in `@qord/editor`, one shared draw path (preview == export), the
modularization rule (page.ts does not grow), decode never in the paint
path.

## Functional Requirements

1. **Duration normalization** (`@qord/editor`, node-tested): source
   probe duration and trim mapping are t0-relative (t0 = first chunk
   timestamp of the index). Every duration/position the editor displays
   or edits for a source is honest regardless of the publisher's clock
   base. Units stay µs end-to-end (`getFileStats().duration` is already
   µs — unit-checked at each call site, not blindly rescaled).
2. **Hover-scrubbing**: pointermove over a video segment block shows a
   floating preview canvas with the frame at that source time.
   Throttled (≤ ~10/s), rides the filmstrip decode/cache pipeline
   (serialize, skip-while-in-flight), hides on pointer leave and during
   segment drag; timeline scrub/keyboard behavior untouched. New
   `tools/editor` module — page.ts does not grow.
3. **Overlay z-order + opacity**: z-order stays array order (v3 rule);
   the panel gains bring-forward/back controls. Optional `opacity=`
   (0–1, default 1) per overlay — EDL v5 additive; the shared draw path
   applies it (globalAlpha), so preview and export stay identical.
4. **Snapping/alignment guides**: while dragging an overlay, its
   position snaps within a px threshold to canvas center-x/y, canvas
   edges, and the bounds edges/centers of other overlays visible at the
   playhead; active guides render as lines while snapping; release
   commits through the existing history. Snap math is node-tested with
   injected candidates; the interaction lives in a `tools/editor`
   module.
5. **Auto-wrap + font family**: optional `maxWidth=` (viewport fraction
   0.05–1) per overlay — greedy word-wrap via the injected measurer,
   `\n` stays a hard break, wraps compose with align/rotation/multi-line
   bounds math. Optional `font=` from a fixed palette (`sans` | `serif`
   | `mono` → canvas font stacks, default `sans`). Both EDL v5 additive
   optional; validation bounds; panel controls (wrap width + toggle,
   font select).

## Non-Functional Requirements

- `@qord/editor` stays framework-free and byte-blind (injected measurer
  and candidates; no canvas/DOM imports).
- One overlay draw path — preview == export, unchanged invariant; export
  rides the shared path for opacity/wrap/font with no compositor changes
  beyond the shared path itself.
- EDL v5 additive-compatible: v4/v3/v2 EDLs validate and render
  identically (new fields all optional with defaults).
- Standing modularization rule: interaction logic in `tools/editor`
  modules; page.ts does not grow.
- Decode work never runs inside the paint path (serialize,
  skip-while-in-flight — hover-scrub inherits the filmstrip pipeline).
- Full battery stays green (`pnpm -r build`, all package tests,
  `npm run selftest`, `dotnet test`).

## Acceptance Criteria

1. `@qord/editor` node tests: t0 normalization on a synthetic
   non-zero-based index (µs asserted); greedy wrap (measurer-injected,
   `\n` hard breaks, maxWidth bounds); snap math (thresholds, candidate
   kinds, active-guide reporting); v5 validation (bounds, defaults,
   old-version compat); z-order reorder helper; opacity/font bounds
   math.
2. CDP pass with screenshots: hover shows correct frames; drag snaps
   with visible guides; z-order buttons change render order; opacity
   slider changes the composite; a long line wraps at maxWidth; font
   switch changes the rendered glyphs.
3. Duration: a bot-style (stream-uptime) source shows t0-relative
   duration and correct trim bounds — checked against a real bot
   recording in the live pass where practical.
4. Full battery green.

## Out of Scope

- Overlay animations/keyframes; audio ducking/EQ (polish-spec deferrals
  stand).
- Touch/small-screen interaction.
- Hover-scrubbing in the SOURCE PICKER (timeline segments only).
- EDL schema churn beyond the listed optional fields; any server,
  wire, or golden-transcript change.
