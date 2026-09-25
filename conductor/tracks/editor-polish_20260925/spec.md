# Spec: Editor Polish — Waveforms, Thumbnails, Text Overlays, Preview QoL

Track: `editor-polish_20260925` · Type: Feature · Depends on:
`editor-tools_20260924` (timeline, undo/redo, zoom, fades EDL v2),
`editor-export_20260924` (renderPlan/mixdown/QOA export),
`clip-editor_20260924` (page shell, /edits API, probe decode) · Status basis:
owner-approved 2026-09-25

## Overview

The editor timeline is functional but blind: audio segments are gray bars,
video segments show no frame content, and there is no way to put text on the
video. This track makes the editor *visible and expressive*:

1. **Waveforms** — zoom-aware peak envelopes on audio-lane segments.
2. **Thumbnails** — per-segment filmstrips on video-lane segments.
3. **Text overlays** — a new EDL **v3** element with rich styling, composited
   in preview AND baked into exported `.qov`.
4. **Preview QoL** — segment labels, audio level meters, selection
   affordances.

All media work happens client-side (the decoded AudioBuffers and range
decoder the page already uses); the server keeps storing EDLs verbatim.

## Functional Requirements

1. **EDL v3 — text overlays** (`@qord/editor`):
   - Additive `overlays` array on EditDecisions: `{ text, startUs, endUs,
     x, y, fontSize, color, align, rotation, fontFamily }` — position as
     viewport fractions, defaults for every field so v2-style minimal
     overlays stay terse. v2 EDLs (no `overlays`) remain valid; validation
     enforces non-empty text, sane ranges (0–1 fractions), overlap rules
     per overlay (same-time overlays allowed, z-order = array order).
   - **Preview**: composited over the rendered video frame at the playhead
     time (canvas text, correct z-order relative to PiP layers).
   - **Export**: `renderPlan` grows overlay layers — the offscreen
     composite draws overlays for each output frame; audio mixdown
     unchanged.
2. **Waveforms** (page + `@qord/editor`):
   - Peak-envelope computation from the page's existing decoded AudioBuffer
     per audio segment: bucketize to ~1 sample per pixel at current zoom,
     cache per (segment, width, zoom), invalidate on zoom/trim change.
   - Drawn under the segment trim bounds; visible trim handles unchanged.
3. **Thumbnails** (page):
   - Per-video-segment filmstrip: decode N frames evenly across the trim
     via the existing range decoder (N ≈ segment width / thumb width),
     cache keyed by (source, sourceUs, size) with LRU eviction; regenerate
     on zoom/trim change; decode is serialized per source (decode cursor
     discipline) and never blocks the frame loop.
4. **Preview QoL**:
   - Segment labels: source name + trim duration drawn on each segment,
     truncated to fit.
   - Level meters: per-audio-lane RMS meters during playback (from the
     playing buffers, not the audio graph).
   - Selection affordances: brighter outline on the selected segment +
     trim duration readout in the toolbar.
5. All new canvas drawing lives in testable pure-helper modules
   (`@qord/editor`: peak bucketization, overlay layout math, label
   truncation math); the page wires buffers/canvas.

## Non-Functional Requirements

- **Readable + modularised (owner directive):** the new features must NOT
  accrete inside the monolithic `tools/editor/page.ts` (~1.2k lines). Split
  the page into focused modules under `tools/editor/` (e.g. `timeline.ts`,
  `preview.ts`, `overlays.ts`, `waveforms.ts`, `thumbnails.ts`, `meters.ts`,
  `state.ts`), with `page.ts` reduced to wiring/composition. Each module has
  one concern, a small typed surface, and no cross-module canvas access.
- `@qord/editor` stays framework-free and node-tested (pure math only).
- EDL v3 is additive and backward compatible (v2 EDLs validate untouched);
  `/edits` server surface unchanged (verbatim JSON, ≤ 64 KiB still enforced
  — rich overlays must not bloat EDLs past it).
- Export determinism: overlay compositing must be identical preview vs
  export (shared draw path in `@qord/editor`).
- Frame loop stays interval-driven; decode work never runs inside the
  paint path (serialize per source; skip-while-in-flight).
- Zoom performance: waveform/thumbnail regeneration debounced; pan/zoom
  repaints reuse caches.

## Acceptance Criteria

1. `@qord/editor` unit tests green: EDL v3 validation (overlays, v2
   compat), peak bucketization, overlay layout math, label truncation.
2. Editor page: audio segments show waveforms that follow zoom + trim;
   video segments show filmstrips that follow zoom + trim; both survive
   undo/redo (HistoryStack co-tests).
3. Overlays: add/edit/delete via UI (text, timing, position, style);
   visible in preview at the right times; exported `.qov` shows identical
   overlays when replayed; v2 EDLs (no overlays) still load and export.
4. QoL: labels visible on segments; meters move with playback audio;
   selected segment shows outline + toolbar duration readout.
5. Battery: `pnpm -r build`, all package tests, `npm run selftest`,
   `dotnet test server/Qord.slnx` green; `/edits` API untouched; golden
   transcript untouched.

## Out of Scope

- Server-side rendering or thumbnail generation (envelope-only).
- Audio ducking/EQ per overlay; animations/keyframes for overlays.
- Thumbnail hover-scrubbing on the filmstrip; drag-to-reposition overlays
  directly on the preview canvas (form editing only in v1).
- Multi-line text wrapping (single-line overlays in v1).
