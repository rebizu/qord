# Spec: Editor Export — Render a Timeline to One Shareable .qov (v0.4 Stage B)

Track: `editor-export_20260924` · Type: Feature (v0.4 track 2 of 2, stage B) ·
Depends on: `editor-tools_20260924` (EDL v2: fades + crossfades),
`clip-editor_20260924` (editor + probing) · Status basis: owner-anchored
2026-09-24 ("edit clips like a video editor"), two-track split A→B.

## Overview

The editor's save button persists an EDL; export turns it into media: a
client-side render of the whole timeline — video lanes composited (base +
PiP, fades, crossfades) and audio lanes mixed (fades, crossfade gains) —
into ONE valid QOV file the user downloads. Fully client-side: the server
stays untouched and envelope-only.

## Functional requirements

1. **Render plan (pure core)** — `@qord/editor` computes the offline render:
   frames at the output fps with per-frame active layers (segment, mapped
   source position, blended alpha incl. fades × crossfade), and the audio
   mixdown placements (timeline offsets → sample positions at the output
   rate, with trim + envelope bounds).
2. **Browser driver** — decodes each source through the existing range
   decoders, composites frames on an offscreen canvas (QovEncoder video
   path), mixes the pre-decoded PCM (resampled to the output rate) and
   encodes QOA audio (QovEncoder audio path), assembles header + chunks +
   END marker into a valid .qov, and downloads it (`edit-<id>.qov`) with
   progress reporting and a disabled-state export button.
3. **Output validity** — the exported file loads in QovStreamingDecoder:
   header carries the output dimensions and audio params, every frame
   decodes (keyframes at a fixed cadence for scrubbing), duration matches
   the timeline, audio chunks carry the mixed PCM.

## Non-functional requirements

- Zero server changes, zero new dependencies, envelope-only (the server
  never sees an export). All render math pure in `@qord/editor`, tested.
- Exports are client artifacts — nothing is stored or shared server-side
  (sharing an export remains possible via the existing clip flow if the
  user uploads it manually).

## Gate (acceptance criteria)

1. Node suite: render plan (frame count, layer alphas through fades and
   crossfades, source-position mapping), audio placements, stream assembly.
2. Live: the shipped two-lane edit (green video + bot audio) exports; the
   downloaded .qov decodes node-side with the expected frame count,
   duration, and present audio; the browser shows progress and downloads.
3. Full battery green.

## Out of scope

Server-side rendering or storage of exports · share links for exports ·
WAV/MP3 import or export · transition kinds beyond crossfade · overlays
with animated keyframes.
