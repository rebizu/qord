# Spec: Honest Adaptation — Manual Rung Override, Low-BW Badge, DTX Stats

Track: `honest-adaptation_20260923` · Type: Feature (v0.2 tier, track 3 of 6) ·
Depends on: `m2-video_20260921` (dual-rung simulcast, quality HUD,
adaptation), `m1-voice_20260921` (DTX counters) · Status basis:
owner-approved 2026-09-23

## Overview

Completes the "visible, never hidden" adaptation cluster: the viewer gets a
**per-tile rung picker** (auto · 160×120 · native) whose pinned choice
suppresses the loss-driven adapter, the tile badge states **why** it's
degraded (`low bw — 160×120` vs `pinned`), and the voice machinery panel
completes the DTX story with a **suppression ratio** and the
packets-dropped-by-loss counter. No new wire verbs — re-`SUBSCRIBE` on a
subscribed sid becomes an in-place rung update.

## Functional requirements

1. **Server: re-SUBSCRIBE updates** — `SUBSCRIBE sid= rung=…` on a sid the
   session already subscribes updates the recorded rung in place
   (auto↔pinned, low↔native) and replies `OK`, instead of the current
   `ERR "already subscribes"`. Unknown sids and non-subscribers keep
   today's semantics. No wire grammar change; behavior pinned by loopback
   tests.
2. **Client: per-tile override** — each video tile gets a rung control
   (`auto · 160×120 · native`). Picking a rung sends the re-`SUBSCRIBE`
   and a `KEYFRAMEREQ` (existing 1/s bucket) so the picture returns ≤1 s.
   While pinned, the loss-driven `adaptRung` is suppressed for that tile;
   returning to `auto` resumes adaptation from the current state.
3. **Low-bandwidth badge** — the per-tile badge states the cause honestly:
   `low bw — 160×120` when the auto-adapter is on the low rung due to loss
   (existing hysteresis state), `pinned 160×120` / `pinned native` when
   manually pinned, alongside the existing rung·kbps·loss readout.
4. **DTX stats completion** — VoicePanel machinery gains the suppression
   ratio (`suppressed ÷ (suppressed + sent)` as "% silence kept off the
   wire") and surfaces the existing `packetsDroppedByLoss` counter.

## Non-functional requirements

- The brand rule is the spec: adaptation stays visible and names its
  cause; no hidden quality swings.
- No new dependencies; no wire grammar change (SUBSCRIBE line unchanged,
  still golden-pinned).
- Standard ERR semantics preserved for unknown sids / unauthenticated.

## Gate (acceptance criteria)

1. Server: loopback tests prove re-SUBSCRIBE updates an existing
   subscription's rung (all transitions) with `OK`, while unknown-sid and
   unauthenticated cases still `ERR`.
2. Client: node tests prove a pinned tile suppresses `adaptRung` under the
   loss signal and that `auto` resumes it; the manual switch sends the
   re-`SUBSCRIBE` + `KEYFRAMEREQ`.
3. Badge: the tile shows `low bw — 160×120` when auto-adapted down and
   `pinned …` when pinned (rendered from `VideoTileStats`).
4. VoicePanel renders the suppression ratio and packets-dropped-by-loss
   from the existing session counters.
5. Full battery green (selftest, dotnet, protocol, `pnpm -r build`) + a
   live browser pass: two video peers, pin a tile to 160×120 (badge shows
   `pinned`, auto tiles unaffected), force loss so auto tiles drop with
   the `low bw` badge, return a tile to `auto` and watch adaptation
   resume.

## Out of scope

Third rung · publisher-side ladder changes (sender adaptation untouched) ·
receive-side DTX gap stats · global quality selector · rung pinning
persistence across reloads.
