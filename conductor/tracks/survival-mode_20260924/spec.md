# Spec: Survival Mode — First-Class Low-Bandwidth Toggle

Track: `survival-mode_20260924` · Type: Feature (v0.3 tier, track 2 of 4) ·
Depends on: `honest-adaptation_20260923` (RungOverride per-tile pins, rung
picker, badge vocabulary), `m2-video_20260921` (dual-rung sender,
re-SUBSCRIBE upsert) · Status basis: owner-approved 2026-09-24
(send+receive scope, top-level toggle, survival+tagline copy, remembered
persistence — all scope options taken as recommended).

## Overview

"Survival mode" as the marketed feature the handoff calls for: one
prominent toggle that protects a bad connection in **both** directions.
Receiver: every tile subscribes at the 160×120 floor. Sender: publish
only the low rung, halving the uplink. Honest copy states exactly what
it does — "keeps video alive at 64 kbps where other apps freeze."

## Functional requirements

1. **Global override (receive)** — a survival flag in @qord/voice layered
   above the per-tile RungOverride: while on, every video tile's
   effective mode is the low rung regardless of its pin; turning it off
   restores each tile's own mode. Toggling re-SUBSCRIBEs affected tiles
   (the in-place upsert semantics from honest-adaptation). The per-tile
   rung pickers render disabled while survival is on.
2. **Send topology (publish)** — while survival is on, a publishing
   camera/screen emits only the low rung sid (the native rung is not
   published — uplink halves). Toggling survival **while publishing**
   switches the outgoing topology live: on → unpublish the native rung
   sid; off → re-publish it (CONFIG + keyframe so new subscribers
   resolve). PUBS reflects the actual topology.
3. **UI + copy** — a prominent toggle button in the voice panel's main
   controls row (next to mic/camera/screen), active state labeled
   "survival mode" with the tagline "keeps video alive at 64 kbps where
   other apps freeze" shown in the panel; tiles show a survival-aware
   badge (badge vocabulary extension: `survival 160×120` / `survival low`).
   The toggle renders for every member (it is a personal preference, not
   an admin control).
4. **Persistence** — the flag is remembered in localStorage
   (`qord.survival`) and applied on session start: subscriptions pin low
   immediately and a fresh publish starts single-rung.

## Non-functional requirements

- Decision logic lives in @qord/voice as framework-free, node-tested code
  (global override semantics + publish-topology decision); apps/web only
  wires UI to it.
- Zero server/protocol changes: SUBSCRIBE (rung upsert), PUBLISH,
  UNPUBLISH, PUBS all exist and are golden-pinned. Zero new runtime
  dependencies.

## Gate (acceptance criteria)

1. Unit: survival beats any per-tile pin and restores it when off; the
   publish-topology decision yields single-rung (low only) when on and
   dual-rung when off, including the live-switch transitions.
2. Live: with a publisher and a viewer on real sockets — toggling
   survival re-subscribes the viewer at 160×120 (PUBS/rung evidence);
   the publisher's PUBS entry drops to the single low sid and returns to
   dual on off; a reload keeps the toggle on.
3. UI: top-level toggle renders, tagline + survival badges show while
   active, per-tile pickers are disabled.
4. Full battery green (selftest, dotnet, protocol suites, `pnpm -r
   build`) + voice suite green.

## Out of scope

fps/bitrate encoder throttles beyond rung selection · per-room or
admin-forced survival defaults · survival affecting audio (voice is
already Opus 16 kHz mono with DTX) · survival for replay/VOD playback.
