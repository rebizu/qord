# Spec: Clip Editor — Timeline, EDL, Multi-Track Playback (v0.4 Stage A)

Track: `clip-editor_20260924` · Type: Feature (v0.4 track 1 of 2) ·
Depends on: `recording-mixing_20260924` (per-sid session files),
`vod-completion_20260923` (recordings/clips HTTP), `inline-clips_20260924`
(player core) · Status basis: owner-approved 2026-09-24 (two-track split
A→B; sources = everything; server-side EDL; full-page editor).

## Overview

A full-page, non-destructive clip editor: arrange recordings, session
tracks, and existing clips on a timeline with separate video and audio
lanes, trim them, overlay video lanes, and play the composition back in
sync — all in the browser. Edits persist as an edit-decision list (EDL:
pure JSON metadata) on the server; media bytes keep flowing through the
existing member-gated range endpoints, untouched (envelope-only). Export
to a single shareable .qov is v0.4 track 2 and out of scope here.

## Functional requirements

1. **Recordable audio (enabling slice)** — audio publishers announce a
   CONFIG header for their audio sid (the same verb video already uses),
   so the recorder stops skipping audio sids: session recording and
   RECORD_START capture voice/music sids into audio files that serve and
   decode (Opus flags/QOA flags branches, receiver precedent). Video
   behavior is unchanged.
2. **Timeline sources = everything** — the source picker lists, per
   room: recording sessions (each per-sid file a candidate lane input),
   standalone recordings, and existing clips (fetched per recording).
   Each source carries room/date/duration/size + publisher label from
   the existing listings (no new wire verbs).
3. **EDL model + server persistence** — an edit is
   `{ lanes: [{kind: video|audio, index}], segments: [{source, from_us,
   to_us, start_us, lane}] }` plus title/room. HTTP CRUD:
   `POST /edits`, `GET /edits?room=`, `GET /edits/{id}`, `PUT /edits/{id}`,
   `DELETE /edits/{id}` (admin `token=` session-gated; create/list need
   room membership; save/delete need the owner or an account admin; EDL
   body capped, JSON-validated). Server stores metadata only — it never
   parses media timestamps beyond storing them (clips precedent).
4. **Editor UI (full page)** — a server-served static editor page
   (clips-player precedent: framework-free `@qord/editor` core + thin DOM
   wiring, same-origin session from `qord.session`) at
   `/edit/{id}`, opened via an "edit" action on completed sessions /
   recordings in the recordings panel and via "new edit". The page shows
   the source picker, lane tracks with trim handles and segment blocks,
   a playhead, and transport (play/pause/seek). Members can open and
   play; only the owner/admin can save.
5. **Synced playback** — the timeline plays through a generalized
   player: per active segment a range-sourced `QovStreamingDecoder`
   (recordings/clips endpoints); video lanes composite on one canvas
   (topmost lane full-frame, lower lanes picture-in-picture); audio lanes
   mix through WebAudio with per-lane gain, decoding Opus-flagged chunks
   via WebCodecs and QOA-flagged via the pure-TS QoaDecoder (receiver
   precedent). Trim bounds are keyframe-aligned where cutting applies.

## Non-functional requirements

- Envelope-only preserved: the server stores/relays EDL JSON and serves
  media bytes it never opens; `duration`/`from_us`/`to_us` are
  client-authored like clip `duration_ms`.
- The EDL/timeline model (validation, overlap/lane math, normalization)
  lives framework-free and is node-tested; no new runtime dependencies
  on either side.
- No WS protocol changes: CONFIG grammar is already pinned (audio
  senders merely start using it); the golden fixture is untouched.
  HTTP endpoints validated in xUnit (recordings/clips precedent).

## Gate (acceptance criteria)

1. Audio: an audio sid with CONFIG announced records end to end
   (RECORD_START or session), serves with range support, and its Opus
   chunks decode; a session with a video + an audio publisher produces
   both files. Loopback-tested.
2. EDL API: create/list/read/save/delete with membership and owner/admin
   gates, cap on EDL size, malformed JSON refused — xUnit.
3. Editor core: EDL validation and timeline math (bounds, lane
   placement, trim normalization, playhead → segment state) node-tested.
4. Playback: a two-lane composition (one video lane + one audio lane)
   plays in sync in the browser against a live server; owner-run visual
   pass for the overlay/PiP and trim-handle interactions.
5. Full battery green (selftest, dotnet, protocol, `pnpm -r build`).

## Out of scope

Export/render to .qov (v0.4 track 2) · transitions, effects, text
overlays · volume automation/pan · undo/redo history · share links for
edits (membership is the gate) · mobile layout · cross-room edits (one
room per edit) · editing while a recording is still live.
