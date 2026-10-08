# Spec: Audio Quality — Fullband Voice + Stereo (`audio-quality_20261008`)

## Overview

Voice is Opus 16 kHz mono and the clip editor exports mono QOA with
monitor-only pan — two documented v1.1 limitations (docs/ROADMAP.md). This
track takes voice to 48 kHz fullband, adds **stereo voice capture** (owner
decision 2026-10-08: full scope), and moves the editor export to **stereo
QOA**, making per-segment pan real in exported files. Wire grammar unchanged
— audio is envelope-routed; the CONFIG header is where honesty lives.

## Functional Requirements

### Voice: 48 kHz fullband, mono + stereo

- Capture: getUserMedia constraints move to 48 kHz; Opus via WebCodecs
  encodes at 48000 Hz, `numberOfChannels` 1 or 2 (stereo = a stereo-capable
  input device; mono mics stay mono — no fake upmix on capture).
- Publish side: `VideoSender`/`VoiceSender` audio path carries the new rate;
  the CONFIG header's `audioChannels`/`audioRate` fields become real per the
  honest-CONFIG rule (mixed-recordings_20260925) — receivers and the editor
  probe must trust the header only for decode parameters, still classify
  mixed by chunk CONTENT (classifyMedia rule stands).
- Receiver: Opus decode at the header-declared rate/channels; AudioContext
  scheduling honors channels; **old recordings stay playable** — mono 16 kHz
  files decode exactly as today (header-driven, no format version bump).
- Stereo voice through the chain: QOA framing supports channels already
  (QoaEncoder(channels, samplerate) exists — bot precedent); receivers'
  QoaDecoder path schedules stereo buffers; SessionPlayer's WebAudio mixing
  upmix/downmix by header; the editor probe classifies stereo voice files
  correctly; bots that send QOA stereo schedule it (bot-media package).
- Survival mode unchanged (audio sid topology as today).

### Editor: stereo QOA export

- Export mixdown renders to a stereo OfflineAudioContext and encodes
  **QoaEncoder(2, rate)** — per-segment `pan` (EDL v4) becomes audible in
  exported files, not just monitor preview (editor-share-mix_20261001's
  documented follow-up).
- Preview graph already mirrors the export param derivation
  (`segmentAudioParams`) — one shared derivation, updated once.
- Export gate: RMS/pan-position checks on the rendered file (0.25-gain and
  hard-L/hard-R pan assertions, extending the editor-export gate precedent).
- duration/bytes honesty: stereo doubles the audio payload; caps and the
  64 KiB/1 GiB style limits re-checked (OPERATIONS.md env caps updated if
  the defaults change).

## Acceptance Criteria

1. Browser gate: two members, one on a stereo device — stereo voice arrives
   (verified by a node-side fixture at the QOA/Opus layer plus the live
   gate), mono mics unaffected; a member on the old client version still
   hears the new fullband voice (decode is header-driven — backward
   compat).
2. Old recordings (mono 16 kHz) play unchanged; new fullband recordings
   play on today's client.
3. Editor gate: exported stereo .qov with hard-L/hard-R segments measures
   the expected channel energy; mono legacy edits export bit-compatibly.
4. Bot path: a stereo QOA bot publishes and members hear both channels.
5. Parity: the CONFIG header honesty rules pinned by tests on all three
   storage providers where recordings land (recording rows unchanged — no
   schema change).
6. Full battery green; GUIDE audio section + OPERATIONS caps updated.

## Out of Scope

Opus multichannel (>2); per-member voice processing changes (noise
suppression etc.); audio bitrate knobs in settings; stereo on the 160×120
survival floor (audio there stays as-is — survival is about video).
