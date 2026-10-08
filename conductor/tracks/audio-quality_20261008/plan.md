# Plan: Audio Quality — Fullband Voice + Stereo

Track: `audio-quality_20261008` · Spec: [spec.md](./spec.md)
Workflow: [conductor/workflow.md](../../../conductor/workflow.md) (TDD, phase
checkpoints, git notes). No wire grammar change; the CONFIG header honesty
rule is the contract. Backward compat (old mono 16 kHz recordings) is pinned
by test, not hoped for.

## Phase 1: Fullband mono voice (16 kHz → 48 kHz)

- [ ] Task: Write failing tests — capture constraint derivation (48 kHz
  target, ideal-not-exact per the safari lesson), Opus config
  (48000/mono) through the WebCodecs path, CONFIG header carrying
  audioRate=48000 (honest-CONFIG rule), receiver decode driven by the
  header, legacy mono-16k headers decode unchanged
- [ ] Task: Implement capture + publish + receive for fullband mono;
  VoiceSender/VideoSender audio paths; Phase Verification & Checkpoint
  (Refer to workflow.md)

## Phase 2: Stereo voice capture through the chain

- [ ] Task: Write failing tests — stereo capture → QOA framing
  (QoaEncoder(2, rate)) → receivers' stereo scheduling → SessionPlayer
  WebAudio mixing by header → editor probe classifyMedia on stereo voice →
  bot-media stereo scheduling; mono devices stay mono (no upmix)
- [ ] Task: Implement the stereo chain (CONFIG audioChannels honest,
  recording path, mixed-recordings compatibility — browser-mixed playback
  sums by header); Phase Verification & Checkpoint (Refer to workflow.md)

## Phase 3: Editor stereo QOA export (pan becomes real)

- [ ] Task: Write failing tests — export mixdown renders stereo
  (OfflineAudioContext 2ch → QoaEncoder(2, rate)); `segmentAudioParams` is
  the ONE derivation updated for both preview and export; export gate
  extends with hard-L/hard-R pan energy assertions; mono legacy edits
  export compatibly
- [ ] Task: Implement stereo export; check payload caps vs OPERATIONS
  env defaults (update docs if defaults change); Phase Verification &
  Checkpoint (Refer to workflow.md)

## Phase 4: Gates + docs + close

- [ ] Task: Live gate (tools/gate): fullband voice between two members
  (old-client compat leg: today's build hears new audio), stereo device leg,
  legacy recording replay leg, stereo bot leg; full battery (`npm run
  selftest`, `dotnet test server/Qord.slnx`, `pnpm -r build`)
- [ ] Task: GUIDE audio section + OPERATIONS caps; AGENTS.md track notes;
  Phase Verification & Checkpoint (Refer to workflow.md)

## Phase: Review Fixes
- [ ] Task: Apply review suggestions
