# Track: M2 Video — camera 2-rung simulcast, rung picker, keyframe gating, HUD

## Overview

M2 adds camera video on top of the M1 voice foundation (handoff §5 M2): two-rung
simulcast (v1 decision: native + 160×120 — two parallel QOV-S sessions, i.e.
two sids with independent seq/frame spaces), per-viewer rung selection driven
by REPORTs, keyframe announcements with a ≤1/s request token bucket, subscriber
REPORT merge → publisher adaptation ladder, and the per-tile quality HUD that
is the product's brand (handoff §4: honest quality).

**Reuse (handoff §6):** adaptation ladder + unit tests from
`@qord/qov` (`qov-adaptation.ts`, covered by the selftest); encoder from
`qov-encoder.ts`; streaming machinery end-to-end from the selftest and the M1
gate harness; HUD wiring pattern from `call.html`/`call.ts`.

## Functional requirements

1. **Two-rung simulcast** — a video publisher encodes each frame at two
   resolutions and publishes two streams: rung 1 (capture/native) and rung 2
   (160×120 floor). Rungs are independent sids in the same room; each rung
   gets its own QovStreamSender (independent seq/frame spaces, handoff §2 job 2).
2. **Keyframe cadence + announcements** — encoder keyframe interval ~1 s; every
   emitted keyframe is announced on the control channel as
   `KEYFRAME frame_id=N` scoped to its sid (`KEYFRAME sid=… frame_id=…`).
3. **Keyframe request token bucket** — receivers may request an immediate
   keyframe (`KEYFRAMEREQ sid=…`) at most 1/s per receiver per sid (spec §2.2);
   the SFU relays to the publisher. Requests beyond the bucket are dropped.
4. **REPORT** — receivers report `REPORT sid=… loss=P rtt=US buf=MS` every
   500 ms (spec §2.2/§6); the SFU merges all subscriber reports per published
   sid (worst loss, max RTT, min buffer) and relays one synthetic REPORT to
   the publisher — the publisher adapts to its worst subscriber (handoff §2).
5. **Rung picker** — each viewer picks which rung to watch from its own
   channel quality (loss thresholds): rung 1 when healthy, rung 2 floor when
   loss degrades; switching = unsubscribe old rung sid + subscribe new +
   (if stuck) one bucketed keyframe request. The SFU's role stays payload-blind:
   it just copies envelopes; gating is honored by rendering only after a
   keyframe-announced frame_id arrives on the new sid.
6. **Quality HUD** — per-video-tile badge (`rung N · kbps · loss%`) fed from
   the receiver's counters and the active rung; extendable machinery panel
   (M1) gains video rows (rung switches, keyframes, loss).
7. **Video tiles** — voice participants with camera render into tiles in the
   voice panel; camera off by default, one click to enable (product guidelines).

## Non-functional requirements

- TDD: server REPORT merge / token bucket / keyframe tracking in xUnit;
  rung-picker thresholds, HUD stat formatting, and keyframe-gating state
  machine node-tested in `@qord/voice` (video-side logic) or a new
  `packages/` module if cleaner.
- Protocol additions (`KEYFRAMEREQ`, REPORT/KEYFRAME args, PUBS media entries)
  update C# + TS + golden fixture in one commit.
- The SFU never parses payloads: rung identity rides the existing sid/envelope
  framing; `KEYFRAME`/`REPORT` are control lines only.

## Acceptance criteria (M2 gate, handoff §5)

- **3-way video**: three browser windows with cameras render each other.
- **Two viewers on different rungs simultaneously**: with one viewer degraded
  (loss sim), the two viewers show different rungs — visible in the HUD badge.
- **Join mid-GOP shows picture ≤1 s**: a viewer subscribing mid-stream renders
  within ~1 s (keyframe interval), via backfill + keyframe request if needed.
- **Rung switches only at keyframes**: rung switches render starting from a
  keyframe-announced frame (state machine node-tested; visually no artifacts).

## Out of scope (M2)

- Screen share + optimize-for-text preset (M3); Electron (M3).
- Recording/VOD (M4). Server-side replay rings (arrive with the datagram
  carrier; spec'd then).
- Automatic per-viewer SFU-side rung picking (the viewer-side picker is the v1
  mechanism; the SFU-side picker revisits when the datagram carrier lands).
