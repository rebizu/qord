# Spec: Mixed Audio+Video Recordings — One File, Both Media

Track: `mixed-recordings_20260925` · Type: Feature · Depends on:
`m4-vod-selfhost_20260922` (recorder), `recording-mixing_20260924`
(sessions/SessionPlayer), `clip-editor_20260924` + `editor-polish_20260925`
(editor probe/lanes), `bot-file-playback_20260925` (bot media sources) ·
Status basis: owner-approved 2026-09-25

## Overview

The QOV format already allows interleaved audio+video chunks in one stream
(the decoder handles both chunk types; the recorder captures whatever
arrives, envelope-only), but no sender produces such a file and few
consumers expect one. Today "record a person" means several files (mic sid
+ camera sids) or a session. This track makes **one mixed recording file a
first-class citizen end to end**: a sender can publish audio+video on ONE
sid, the probe classifies it `mixed`, and every player (editor,
SessionPlayer, clip player, watch stage) consumes both media from that one
file. The recorder and server protocol stay untouched.

## Functional Requirements

1. **Mixed kind in the probe layer** (`@qord/editor` + page `sources.ts`):
   classification returns `'video' | 'audio' | 'mixed'` by scanning chunk
   types in the index (first-chunk sniffing extended: file HAS video chunks
   AND audio chunks). Consumers branch on all three.
2. **Bot mixed mode** (`tools/bots/example.ts`): `--mixed <wav>` publishes
   ONE sid carrying generated video frames interleaved with the WAV/QOA
   audio — the agent-verifiable proof that format → recorder → decode all
   work. The `--gate` harness counts BOTH envelope kinds on that sid.
3. **Browser combined publisher** (`apps/web` voice session): turning on
   the camera publishes ONE video sid whose encode loop interleaves the
   mic capture (existing QOA audio path) with the camera frames — one
   recordable sid per person. Survival mode keeps its current topology
   (low-rung sid stays video-only; combined publishing is the default
   camera path only when not in survival mode). Mic-only and camera-off
   paths unchanged.
4. **Editor**: adding a mixed source creates a video segment AND an audio
   segment from the same file (both lanes), preview plays both together
   (existing SegmentVideoPlayer + SegmentAudioPlayer over one SourceMedia),
   and export mixes its audio like any audio segment.
5. **SessionPlayer**: a mixed session track renders its video canvas AND
   contributes its audio to the mix — classified by content, one decoder.
6. **Clip player + watch stage**: mixed files play with picture and sound
   (clip player: decode loop already handles both chunk types — wire its
   audio scheduling; watch stage: same decoder path as the replay player).
7. **Recorder unchanged**: chunks arrive, reassembler feeds, WriteChunk
   writes — envelope-only preserved. CONFIG for a combined sid carries the
   video dims AND real audio channels/rate (the header already has both
   fields; senders must fill them honestly).

## Non-Functional Requirements

- Envelope-only untouched; no wire/verb changes; golden transcript
  untouched.
- Probe classification stays node-testable (`@qord/editor` pure function
  over chunk-type lists).
- The lane-classifier rule from editor-polish stands for video-only and
  audio-only files; `mixed` requires evidence of both.
- Editor modules keep one-concern-per-file (standing modularization rule).
- Live gates: bot mixed `--gate` (both envelope kinds counted), editor
  mixed-source placement + preview, mixed .qov decodes standalone.

## Acceptance Criteria

1. `@qord/editor` tests: classification returns `mixed` only when both
   chunk types are present; `video`/`audio` unchanged for pure files.
2. `node tools/bots/example.cjs <ws> <bot_token> --mixed <wav> --gate <inv>`
   exits 0 — video AND audio envelopes both observed on the mixed sid;
   the recorded file decodes with both media.
3. Browser: camera-on publishes one combined sid (CONFIG honest, frames +
   mic audio interleaved); recording it yields a mixed file; survival mode
   unaffected (video-only low rung).
4. Editor: mixed source appears once in the catalog; adding places both
   segments; preview plays picture + sound; export includes its audio.
5. SessionPlayer/clip player/watch stage each play a mixed file with
   picture + sound.
6. Full battery: `pnpm -r build`, all package tests, `npm run selftest`,
   `dotnet test server/Qord.slnx`; golden diff empty.

## Out of Scope

- Server-side remixing/transcoding of any kind.
- Retroactive pairing of old separate files (they keep working as today).
- Per-track volume/ducking inside a mixed file (one audio lane by
  definition).
- Watch-together presenter sync changes (stage plays the file as-is).
