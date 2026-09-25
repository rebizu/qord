# Spec: QordBot Library — Extract Bot Core From the Example

Track: `bot-core_20260925` · Type: Refactor (no behavior change) · Depends on:
`bot-file-playback_20260925` (PcmSource seam, example bot), `bot-api_20260924`
(bot identity, voice-only rules) · Status basis: owner-approved 2026-09-25

## Overview

Everything that makes a bot a bot currently lives inline in
`tools/bots/example.ts`: nameless join + AUTH correction (which is what
announces `bot=1`), single audio sid PUBLISH + CONFIG announcement, the
timer-driven PcmSource pump into QOA encode → envelopes, speaking
announcer, EOS unpublish, clean close. Any self-hoster writing their own
bot must copy-paste that wiring. This track extracts it into a reusable,
node-tested **`@qord/bot`** package exposing a small `QordBot` API; the
example becomes a thin CLI over the library. No wire, server, or behavior
changes — the existing live gates are the regression proof.

## Functional Requirements

1. **`@qord/bot` package** (new, framework-free, node-tested):
   - `QordBot.connect({ url, token, sid?, room?, name? })` — performs the
     bot handshake: nameless JOIN (preserving the identity-correction that
     announces `bot=1`), `bot_` AUTH, identity check (`role === 'bot'`).
   - `bot.play(source: PcmSource, opts?)` — publishes the audio sid,
     announces CONFIG, runs the timer-driven pump (timer, never rAF) from
     the source through `QovEncoder.encodeAudio` → `QovStreamSender` →
     envelopes, drives speaking on/off, and unpublishes at end-of-stream.
     Resolves when the source ends (or on `stop()`).
   - `bot.stop()` — early stop; `bot.close()` — idempotent teardown
     (unpublish + BYE).
   - Options surface: sid, frame cadence, speaking-announcer toggle —
     with the current example values as defaults.
2. **Example as thin CLI**: `tools/bots/example.ts` composes the library
   with its four sources (synth, WAV, MP3-via-optional-dep, `--source`
   module) and keeps its CLI flags, gate harness, and output format.
3. **Docs**: `tools/bots/README.md` gains a "write your own bot" section
   showing the `QordBot` API as the primary path (PcmSource stays the
   audio-seam doc).

## Non-Functional Requirements

- Zero behavior change on the wire: same lines in the same order for the
  same scenarios; golden transcript untouched.
- Unit tests via injected socket factory (the `connection.test.ts`
  pattern): scripted server lines in, asserted wire lines out, no live
  server needed.
- `@qord/bot-media` stays dependency-free (sources only); `@qord/bot`
  depends on `@qord/protocol`, `@qord/qov`, `@qord/voice`, `@qord/bot-media`.

## Acceptance Criteria

1. `@qord/bot` unit tests green: handshake line sequence (incl. nameless
   join), publish/CONFIG ordering, pump cadence from a scripted source,
   speaking on/off, EOS unpublish, stop/close idempotence, non-bot
   identity rejected.
2. All four example modes re-verified live against a container: synth,
   `--file` WAV, `--file` MP3 (optional decoder), `--source` module —
   gates exit 0 with unchanged check semantics.
3. Full battery: `pnpm -r build`, all package tests, `npm run selftest`,
   `dotnet test server/Qord.slnx` green; golden diff empty.

## Out of Scope

- New bot capabilities (pause/seek/playlist/queue, volume, mixing) —
  future work on the same API.
- Browser bots; any server/wire change; changes to `PcmSource`.
