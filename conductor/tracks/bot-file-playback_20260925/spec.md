# Spec: Bot Audio File Playback — Native WAV + Official Decoder Seam

Track: `bot-file-playback_20260925` · Type: Feature · Depends on:
`bot-api_20260924` (bot accounts, example bot, envelope gate), `m1-voice_20260921`
(QOA audio path, MULTIRATE) · Status basis: owner-approved 2026-09-25

## Overview

Bots are voice-only by design (bot-api_20260924), but the example bot can only
synthesize a two-tone chord — file playback is what makes "music bot" real.
This track adds **audio file playback to bots**: a `PcmSource` contract that
any decoder can implement, a **native pure-TS WAV reader** shipping in-repo,
and an **official third-party decoder seam** so formats we don't ship (MP3)
work after one user-side install — with zero bundled dependencies required to
not use them. No server or wire changes; envelope-only stays untouched; all
decoding stays client-side in the bot process.

## Functional Requirements

1. **`@qord/bot-media` package** (new, framework-free, node-tested per
   protocol/editor precedent):
   - `PcmSource` contract: pull-based `readFrame()` returning a 16 kHz mono
     `Float32Array` (matching `MULTIRATE.sampleRate`), a declared frame size
     convention, `length` metadata when known, and end-of-stream signaling.
     Invariants the sender pipeline relies on are part of the contract.
   - `WavPcmSource`: **full WAV coverage** — PCM 16/24/32-bit integer +
     32-bit float, mono/stereo/multichannel (downmixed), WAVE_FORMAT_PCM and
     WAVE_FORMAT_EXTENSIBLE header forms; malformed/truncated files fail with
     clear errors, never garbage audio.
   - **Linear resampler** to 16 kHz from any declared rate (44.1/48/96 kHz
     typical); downmix before resample.
   - **Streaming**: pull-based frames read on demand from the file — a
     multi-hour file never loads fully into memory.
2. **Example bot playback mode** (`tools/bots/example.ts`): `--file
   song.wav` streams the file through `QovEncoder.encodeAudio` (QOA) →
   `QovStreamSender` → envelopes, replacing the synth source for the
   duration of the stream (then ends cleanly with UNPUBLISH/BYE).
3. **Official third-party decoder seam**: `--source <module>` performs a
   dynamic `import()` of a user-installed module exporting a `PcmSource`
   factory; a missing module produces a clean error naming the interface.
4. **MP3 as an optional dependency**: `mpg123-decoder` (WASM) added to
   `optionalDependencies` — after `pnpm install` it is present, and
   `--source` + docs make MP3 work out of the box; the repo's own code
   never imports it (gated at runtime, listed as optional).
5. **Docs**: a "bringing your own decoder" section (bot README or
   `tools/bots/` doc) — the `PcmSource` invariants, a worked MP3 recipe via
   the bundled-optional `mpg123-decoder`, and an `ffmpeg`-to-WAV alternative.
6. **Gate**: the example bot's `--gate` harness extends to file mode
   (`--file <wav> --gate <inv>`): a listener counts real envelopes flowing
   from the FILE source end-to-end (exit 0 on pass), proving the SFU media
   path for file playback exactly like the synth path.

## Non-Functional Requirements

- Zero new hard dependencies: `mpg123-decoder` is optional and dynamically
  imported; `@qord/bot-media` itself depends only on workspace code.
- Node-testable: WAV parsing, downmix, and resample math are pure functions
  with unit tests (fixtures generated in-test — tiny hand-built WAV buffers
  covering each bit depth and header form).
- Envelope-only preserved; no server, wire, or golden-transcript changes.
- Quality gate: `pnpm -r build` (tsc strict), workspace test lattice, and
  `npm run selftest` stay green; the bot envelope gate stays exit-0.

## Acceptance Criteria

1. `@qord/bot-media` unit tests green: WAV variants (16/24/32-int,
   32-float, EXTENSIBLE, stereo→mono, 44.1/48→16 kHz resample), malformed
   file errors, streaming frame pulls, contract invariants.
2. `node tools/bots/example.cjs <ws> <bot_token> --file <wav> --gate <inv>`
   exits 0 — listener receives audio envelopes sourced from the file.
3. `--source` with a user-decoder module plays that module's audio; missing
   module errors cleanly naming `PcmSource`.
4. MP3 recipe verified with the optional dependency installed (a real MP3
   plays through the gate) — owner-run if the fixture needs licensing care,
   agent-verified with a tiny generated MP3 if the decoder accepts it.
5. Full battery: `pnpm -r build`, package tests, `npm run selftest`,
   `dotnet test server/Qord.slnx` green; no wire fixture changes.

## Out of Scope

- Server-side decode/transcode of any kind (envelope-only rule).
- Hand-rolled MP3 or any decoder implemented in-repo.
- Loudness normalization, pause/seek/playlist controls, browser-bot decoders
  (`decodeAudioData`) — natural follow-ups on the same seam.
- Native Opus file playback (Opus-in-Ogg etc.) — same seam, later.
- Voice-channel UX changes (queueing, now-playing) — this track is the
  playback engine only.
