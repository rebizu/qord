# Spec: Editor Tools — Ergonomics, History, Clip Sources, Fades & Crossfade

Track: `editor-tools_20260924` · Type: Feature (v0.4 stage A completion) ·
Depends on: `clip-editor_20260924` · Status basis: owner-approved 2026-09-24
("make a track for these features" — the four slices from the capability map,
in recommended order).

## Overview

Completes the clip editor's standard-editing toolkit: precise timeline
interaction (scrubbing, keyboard shortcuts, snapping), undo/redo and
timeline zoom, clip sources in the picker (spec debt from
clip-editor_20260924's "sources = everything"), and the transitions
family — per-segment fades and crossfades between adjacent clips.

## Functional requirements

1. **Scrub & seek** — click/drag on the ruler or timeline background seeks
   the playhead; playback continues from the seeked position.
2. **Keyboard shortcuts** — Space play/pause, S split at playhead,
   Delete/Backspace remove the selection, ←/→ nudge the playhead by one
   frame (~33 ms), Home seeks to start. Ignored while typing in inputs.
3. **Snapping** — while dragging a block's body or edges, positions snap
   to the playhead, to neighbouring segment edges on the same lane, and to
   whole-second marks, with a pixel threshold; a magnet toggle disables it.
4. **Zoom** — timeline zoom controls (fit + stepped levels) with horizontal
   scrolling; ruler ticks adapt to the visible scale.
5. **Undo/redo** — every mutating operation (add/move/trim/split/delete)
   snapshots the EDL; Ctrl+Z / Ctrl+Y (+ toolbar buttons) step back and
   forward; history capped.
6. **Clips as sources** — the picker lists a room's clips (via the
   per-recording clip listings) alongside recordings; clips place, trim,
   and play like any source (decode through the sessionless share-bytes
   endpoint).
7. **Fades** — per-segment `fadeInUs`/`fadeOutUs`: video fades to/from
   black, audio gain ramps; bounded to the segment's own span.
8. **Crossfade** — optional `transition: {kind:'crossfade', us}` on a
   segment declares an overlap with the previous segment on the same lane;
   validation permits exactly that much overlap (still rejecting undeclared
   overlap); playback blends video alpha and audio gain through the window;
   UI sets it on the selected segment.

## Non-functional requirements

- No wire or golden changes: the EDL stays JSON metadata; new fields are
  additive and optional so existing EDLs remain valid. No server changes.
- EDL validation and blend/crossfade math live in `@qord/editor` and are
  node-tested; browser interaction is verified live.

## Gate (acceptance criteria)

1. Node suite: transition-overlap validation (declared overlap accepted,
   undeclared rejected), fade bounds, active-segment math through a
   crossfade window, crossfade alpha helper.
2. Playback: a crossfade composition shows both segments active in the
   window with blended output (pixel sampling mid-window differs from both
   endpoints); fades read as brightness ramps.
3. Interaction live pass: scrub/seek, shortcuts, snap, zoom, undo/redo in
   the browser against a live server.
4. Clips: a cut clip appears in the picker, places on the timeline, plays.
5. Full battery green.

## Out of scope

Export/render (v0.4 stage B track) · text overlays · filters · speed
changes · real waveforms/thumbnail strips · keyframes · reverse playback ·
mobile layout.
