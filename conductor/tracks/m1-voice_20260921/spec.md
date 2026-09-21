# Track: M1 Voice — N-way voice channels via the SFU

## Overview

M1 adds voice to qord's text foundation (handoff §5 M1): click-to-join voice
channels with N-way audio fanned out by the QOV-S SFU (publish once, copy per
subscriber — the M0 fan-out path carries it unchanged), VAD + push-to-talk,
Opus 16 kHz mono speech encoding with DTX silence gating, presence, and
speaking rings. Type: Feature milestone.

**Reuse (handoff §6):** the mic capture path ports from `qov-sp/src/call.ts`
(capture clock, AEC/NS/AGC constraints, DTX RMS gate); Opus via WebCodecs
`AudioEncoder`/`AudioDecoder`; QOV-S machinery from `@qord/qov` (already
extracted); SFU fan-out from `Qord.Sfu` (already loopback-proven).

## Functional requirements

1. **Voice channels** — clicking a voice channel joins audio instantly (camera
   off; there is no video yet); leaving voice ≠ leaving the chat room. A voice
   channel is an SFU room namespaced `vc:<channel>`; the text room stays
   separate, both connected from one web client simultaneously.
2. **N-way audio via SFU** — each participant publishes one audio sid
   (`PUBLISH <sid> audio`); every other participant subscribes (`SUBSCRIBE
   <sid> rung=auto`); the SFU copies envelopes per subscriber (M0 path, now
   exercised with real audio).
3. **Capture** — `getUserMedia` with AEC/NS/AGC constraints (echo/no-echo gate
   requirement); capture clock from `call.ts`; Opus 16 kHz mono via WebCodecs;
   QOV-S streaming sender fragments/batches audio chunks per spec §3/§3.1.
4. **DTX** — RMS silence gate (ported RMS threshold logic): when the gate is
   closed, chunks are suppressed (not sent) and the suppressed-bytes counter
   increments; user-visible setting "don't transmit silence" (default ON).
5. **VAD + PTT** — speaking state derives from the same RMS gate; hold-key
   push-to-talk (configurable keybind) forces the gate open while held; mode
   setting: voice-activity (default) or push-to-talk.
6. **Speaking rings** — senders announce speaking start/stop as a control line
   (`SPEAKING name=… state=on|off`, rate-limited by the gate itself); voice UI
   renders a speaking ring per tile/participant.
7. **Presence** — mute/deafen state (buttons + Ctrl+Shift+M / Ctrl+Shift+D)
   broadcasts as `PRESENCE name=… muted=… deafened=…`; the server backfills a
   `MEMBERS` line to joiners so late joiners see the full participant list
   (closes the M0 presence gap); chat view and voice share presence state.
8. **Loss simulator** — client-side setting (percent drop on outgoing audio
   envelopes) with honest counters; used to demonstrate DTX suppression at the
   gate.

## Non-functional requirements

- TDD per workflow: logic separable from browser APIs (RMS gate, DTX counter,
  speaking-state machine, presence store testable in node; WebCodecs/
  getUserMedia paths wrapped behind interfaces).
- Protocol additions (SPEAKING, PRESENCE, MEMBERS) update BOTH `@qord/protocol`
  and `Qord.Sfu` plus the golden transcript fixture in one commit.
- SFU stays payload-blind: audio flows as opaque envelopes; speaking state
  travels as control lines, never parsed from media.
- Suppressed-bytes counter is surfaced (product guidelines: DTX is a feature,
  not a hidden optimization).

## Acceptance criteria (M1 gate, handoff §5)

- **3-way audio**: three browser windows in one voice channel hear each other
  (verified via browser automation + scripted third client where needed).
- **Loss simulator shows DTX suppression**: with silence present and the gate
  closed, the suppressed-bytes counter grows while envelope throughput drops;
  with PTT held / speech present, audio flows.
- **No echo with AEC constraints**: capture uses `echoCancellation: true` (+
  noiseSuppression, autoGainControl) — verified by reviewing constraints and a
  live loopback check between two windows on one machine.

## Out of scope (M1)

- Video rungs, REPORT merge → publisher ladder, keyframe gating (M2).
- Replay ring buffers (server-side; M2 when video needs them).
- Recording, clips (M4). Native shell + global hotkey (M3; PTT is in-page).
- Quality HUD machinery panel beyond DTX counter (M2 polish).
