# Spec: Watch-Together — Synchronized QOV Playback via the SFU

Track: `watch-together_20260924` · Type: Feature (v0.3 tier, track 3 of 4)
· Depends on: `m4-vod-selfhost_20260922` (recordings + member-gated range
serving), `honest-adaptation_20260923` (room relay/backfill precedents) ·
Status basis: owner-approved 2026-09-24 (room recordings only,
presenter-locked with handover, late joiners see the stage and click to
load, stage above chat).

## Overview

A room can watch one of its recordings together: a **presenter** starts a
watch session, and every member's player follows play/pause/seek through
room-relayed control lines. The presenter is locked (handover is
explicit); the video bytes stream member-gated over the existing HTTP
range endpoint — the SFU only relays tiny control lines, never media.

## Functional requirements

1. **Watch session (wire)** — `WATCH_START rec=<id>` (room member; the
   recording must belong to this room; ERR "watch session active" if one
   is already live) opens the session and makes the sender presenter:
   broadcast `WATCH rec=<id> pos=<ms> state=paused by=<label>` to the
   room. `WATCH_TS pos=<ms> state=playing|paused` is **presenter-only**
   (sent on actions + a ~5 s heartbeat while playing): server updates the
   room session and relays `WATCH …` with a server `at=<unix ms>` stamp.
   `WATCH_STOP` (presenter-only) ends it: broadcast `WATCH_STOP rec=<id>`.
   `WATCH_TAKE to=<escaped name>` (presenter-only) hands control to that
   room member: broadcast `WATCH_TAKEN by=<new label>`.
2. **Presenter rules** — exactly one controller at a time. Non-presenters'
   WATCH_TS/WATCH_STOP/WATCH_TAKE are ERRs, never session aborts. If the
   presenter disconnects, the session ends with `WATCH_STOP` (anyone may
   start a new one). Late joiners get the current session in the AUTH
   backfill (`WATCH …` line after PUBS) — the stage shows the live
   position and their player loads only on click.
3. **Playback + sync (client)** — the watch stage renders above chat:
   canvas, play/pause, seek. Followers compute the expected position from
   `pos + (now − at)` while playing and auto-correct when drift exceeds
   ~1.5 s; presenter actions apply instantly. Members load the video
   bytes lazily (click) through `GET /recordings/{id}?token=` — the
   sessionless /c surface is untouched. The recordings panel gains a
   "watch together" action per recording; the presenter sees presenter
   controls, followers see follow state ("controlled by X").
4. **State lifecycle** — room-scoped, in-memory, ephemeral: the session
   ends on presenter disconnect or WATCH_STOP and on server restart
   (recordings themselves persist). Handover requires the target to be a
   room member (label resolved through the room membership).

## Non-functional requirements

- Wire additions are golden-pinned on both sides in ONE commit:
  verbs `WATCH_START`/`WATCH_TS`/`WATCH_STOP`/`WATCH_TAKE`, broadcasts
  `WATCH`/`WATCH_STOP`, and the backfill `WATCH` line. No new HTTP
  endpoints; media bytes never touch the control channel (envelope-only).
- Sync math (expected position + drift threshold) is framework-free and
  node-tested (@qord/protocol `watch.ts`).
- Zero new runtime dependencies.

## Gate (acceptance criteria)

1. Loopback: member WATCH_START/TS on a foreign room ERR; presenter
   TS relays to the room with `at=`; non-presenter TS ERRs; TAKE moves
   control (old presenter TS now ERRs, new presenter relays); presenter
   disconnect ends the session with WATCH_STOP; backfill carries a live
   session; golden dual contract in one commit.
2. Live pass: presenter starts a watch from the recordings panel in the
   browser, a scripted second member follows position changes (play,
   seek, pause observed via WATCH relays), handover moves control, and a
   fresh join receives the backfill WATCH line.
3. Sync math unit-green (drift threshold, pause semantics).
4. Full battery green (selftest, dotnet, protocol suites, `pnpm -r
   build`).

## Out of scope

Watching public clips · multi-source playlists · chat reactions
overlays · voice-ducking during playback · persistent watch state across
restarts · watch parties larger than the room (invites already gate the
room) · frame-exact sync (± drift threshold is the contract).
