# Spec: Recording Mixing — Room Sessions, Synced Multi-Track Playback

Track: `recording-mixing_20260924` · Type: Feature (v0.2 tier, track 6 of
6) · Depends on: `m4-vod-selfhost_20260922` (per-sid recording, replay,
caps, retention, recovery), `vod-completion_20260923` (player, live-tail,
clip machinery), `m2-video_20260921` (dual-rung PUBLISH/PUBS surface) ·
Status basis: owner-scoped 2026-09-24 (approach, lifecycle, joiner and
UX decisions taken this round; session grouping over container change or
client-side mix publisher).

## Overview

"Recording mixing" without breaking the envelope-only gate: a **room
recording session** records every publisher to its **own** file (the
existing per-sid recorders, untouched — payloads are still copied, never
opened), groups them under one session row, and the **player syncs the
tracks and mixes the audio in the browser** (WebAudio). One click records
the whole room; playback looks and sounds like one recording.

## Functional requirements

1. **Session lifecycle (wire)** — `SESSION_START room=` (admin-gated:
   effective room admin, same gate as RECORD_START) opens a session and
   auto-records **every currently publishing sid** in the room;
   `SESSION_STOP room=` finalizes all its tracks and closes the session.
   Replies `SESSION_STARTED sess= room= recorded=N` / `SESSION_STOPPED
   sess= room=`; broadcasts `SESSION sess= room= state=started|stopped`
   to the room (RECORDING pattern). `SESSIONS room=` (member-visible)
   lists `SESSIONS count=N` + `SESSION_ROW sess= room= started_ms=
   ended_ms= recordings=N state=`.
2. **Auto-attach** — while a session is active, any publisher who starts
   publishing (audio or video, incl. the second rung sid? no: audio sids
   and camera/screen native rungs — one recorder per published media sid
   as today) is recorded into the session from that moment; UNPUBLISH or
   disconnect finalizes that track but it stays in the session.
   Anonymous publishers follow the existing rule (recording needs an
   account). A sid is recorded at most once: with a session active,
   per-sid `RECORD_START sid=` on an already-recorded sid is an ERR
   ("already recording"); outside sessions today's behavior stands.
3. **Storage** — `recording_sessions(id, room, started_ms, ended_ms,
   state)`; `recordings` rows gain `session_id` (0 = standalone).
   `RECORDINGS room=` listing rows gain `sess=` (additive). Startup
   self-heal extends to sessions: an orphaned `recording` session row is
   finalized at boot alongside its tracks (RecoverOrphans).
4. **Caps** — recorder slots still bound by `Recording:MaxConcurrent`
   per track; SESSION_START records as many live sids as slots allow
   (`recorded=N` says exactly how many) and mid-session attaches respect
   the same cap (unslotted sids are simply not recorded). MaxFileBytes,
   retention and the hourly sweep apply per track file as today.
5. **Playback (client)** — the recordings panel groups session tracks
   under their session row; the player gains a **session mode**: one
   timeline spanning the session (origin = earliest track start), one
   video canvas, every audio track decoded and **summed via WebAudio**
   with per-track gain, per-speaker tiles for video tracks. Scrubbing
   seeks all decoders (existing keyframe-aligned clip cutting stays
   per-track). Live-tail: an in-progress session plays the tracks that
   exist so far (live-tail overlay behavior per track).

## Non-functional requirements

- **Envelope-only preserved**: no server-side decode, mix or mux — the
  SFU writes the same per-sid envelope streams as M4; "mixing" exists
  only in the browser at playback. Session verbs carry metadata only.
- Dual contract: new verbs/replies/broadcasts land in @qord/protocol +
  C# + the golden fixture in ONE commit; existing lines unchanged
  (RECORDINGS rows gain `sess=` additively).
- Zero new dependencies (WebAudio is a platform API); SQLite via the
  existing QordDb schema (migrate-in-place like prior tables).

## Gate (acceptance criteria)

1. Store: session row lifecycle round-trips; recordings attach with
   session_id; orphan session recovery finalizes at boot.
2. Wire: member SESSION_* → ERR; broadcasts reach the room; live PUBS
   snapshot + mid-session PUBLISH both attach recorders; double-record
   guard ERRs; `recorded=N` honest under the cap; golden fixture pins
   all new lines both sides in one commit.
3. Playback: a two-track session plays synced (offsets from track
   starts), audio sums, scrub seeks both decoders, per-track clip cut
   still works from a session track.
4. Full battery green (selftest, dotnet, protocol suites, `pnpm -r
   build`) + a live pass: two scripted publishers, owner starts a
   session, a third publisher joins mid-session, stop → three tracks in
   one session, player plays them synced in the browser.

## Out of scope

Single-file/interleaved container · server-side audio mixing or muxing
(envelope-only gate) · client-side mix publisher · session-wide clip
cutting (cuts stay per-track) · auto-record policy (manual, admin-gated
only in v1) · per-session quotas · VAD annotations · download-as-one
export.
