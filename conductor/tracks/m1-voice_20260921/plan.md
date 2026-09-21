# Plan: M1 Voice

Track: m1-voice_20260921 · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). All paths repo-relative.

## Phase 1: Protocol + server — presence, members backfill, speaking relay [checkpoint: 4544af7]

- [~] Task: Write failing xUnit tests for MEMBERS backfill + PRESENCE relay
  - After AUTH OK the server sends `MEMBERS names=<escaped,list>`; `PRESENCE
    name=… muted=… deafened=…` relays to all members and persists in room
    state; presence backfilled in MEMBERS (`PRESENCE` lines follow MEMBERS on
    join); pre-AUTH rejection cases.
- [x] Task: Implement members/presence to green (C#)
  - Room member list snapshot + per-member presence state; broadcast on change;
    MEMBERS + PRESENCE replay after AUTH (before chat history).
- [x] Task: Extend @qord/protocol (builders + parsers) and golden fixture
  - MEMBERS/PRESENCE/SPEAKING in `Verbs`/`parseServerLine` + fixture entries;
    TS tests green; fixture updated in the same commit (drift gate).
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 2: Voice capture + encode (client TS, ported from call.ts) [checkpoint: 3bab8ff]

- [x] Task: Port mic pipeline + capture clock from qov-sp call.ts
  - `apps/web/src/lib/voice/capture.ts`: getUserMedia with
    `echoCancellation/noiseSuppression/autoGainControl: true`, 16 kHz mono
    downmix, frame clock; browser-API seams for testability.
- [x] Task: Port DTX RMS gate with failing node tests first
  - `voice/dtx.ts`: RMS threshold state machine (open/close, hold-open time),
    suppressed-bytes counter; node tests cover gate transitions + counters.
- [x] Task: Opus encoder wiring + QOV-S audio sender
  - `voice/sender.ts`: WebCodecs `AudioEncoder` (opus, 16 kHz mono) → QOV-S
    sender → media envelopes over `SfuConnection.sendMedia`; PTT force-open;
    loss-simulator drop % wrapper with counters; browser smoke + logic tests.
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Playback + voice UI [checkpoint: eeb7743]

- [ ] Task: Audio receive path — decoder + playback scheduling
  - `voice/receiver.ts`: `AudioDecoder` (opus) fed from received envelopes
    (QOV-S streaming-decoder chunking), AudioContext playback with a small
    jitter buffer; per-sid gain/mute; node tests for buffering decisions.
- [ ] Task: Voice channel UI in apps/web
  - Join/leave voice channel (instant join), speaking rings from SPEAKING
    lines, participant tiles with presence badges, DTX + PTT/VAD + loss-sim
    settings in a voice panel, suppressed-bytes counter visible.
- [ ] Task: Keyboard shortcuts + presence wiring
  - Ctrl+Shift+M mute / Ctrl+Shift+D deafen, PTT hold key (configurable in
    settings object); PRESENCE broadcasts wired to both views.
- [ ] Task: Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 4: M1 gate verification [checkpoint: 21450c8]

- [x] Task: 3-way audio live check
  - Three windows in one voice channel (browser automation + scripted client
    where needed); all three publish and subscribe; speaking rings light per
    talker.
- [x] Task: DTX + loss-sim gate check
  - With loss sim active and silence present: suppressed-bytes grows, envelope
    rate drops; PTT held: audio flows; echo/AEC constraints verified live.
- [ ] Task: Phase Verification & Checkpoint — M1 gate, stop for review
  - `npm run selftest`, `pnpm -r test && pnpm -r build`, `dotnet test
    server/Qord.slnx` all green; verification report attached as git note;
    stop for owner review.
