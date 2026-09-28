# qord bots — audio playback

The example bot (`example.ts` → `example.cjs`) publishes voice-channel audio
through the **`PcmSource` contract** from [`@qord/bot-media`](../../packages/bot-media).
Every audio source — the built-in synth, native WAV, MP3 via an optional
decoder, or your own module — is the same pull-based interface, so the send
path never knows where the audio came from:

```
PcmSource (16 kHz mono pull-frames) → QovEncoder.encodeAudio (QOA) → envelopes → /ws
```

## Usage

```bash
# mint a bot first (admin): POST /bots?token=<ses_…>  or  BOT_MINT name=jingle room=general

node tools/bots/example.cjs ws://<host>:8080/ws <bot_token>                      # synth chord (demo, until Ctrl-C)
node tools/bots/example.cjs ws://<host>:8080/ws <bot_token> --file song.wav      # native WAV playback
node tools/bots/example.cjs ws://<host>:8080/ws <bot_token> --file song.mp3      # MP3 (needs optional decoder)
node tools/bots/example.cjs ws://<host>:8080/ws <bot_token> --source my-decoder --file song.ogg
node tools/bots/example.cjs ws://<host>:8080/ws <bot_token> --mixed song.wav     # MIXED: audio + generated video on ONE sid
node tools/bots/example.cjs ws://<host>:8080/ws <bot_token> --file song.wav --gate <invite_token>  # live gate
```

Demo mode ends the stream itself (UNPUBLISH) when a finite source (file)
reaches end-of-stream.

## Mixed mode (--mixed)

`--mixed [song.wav]` publishes ONE sid carrying generated video frames
interleaved with the audio (bare `--mixed` uses the synth chord). Bots are
voice-only, so the sid stays an audio publish — the SFU is envelope-only and
routes/records by sid without opening packets, so the video packets ride it
untouched. The CONFIG header is honest (real dims + mono 16 kHz) and the
envelope mediaType byte is per-packet (0 video / 1 audio), so recording the
sid yields a mixed `.qov` the editor and players handle natively. The
`--gate` harness counts BOTH envelope kinds on the one sid (exit 0 = pass).

## Native WAV support

`WavPcmSource` reads WAV files without loading them into memory (streaming
pull from a node fs-backed byte window) and converts everything to the
pipeline rate (16 kHz mono):

- PCM 16/24/32-bit integer and 32-bit IEEE float (`audioFormat` 3)
- WAVE_FORMAT_EXTENSIBLE (format resolved from the SubFormat GUID)
- mono/stereo/multichannel — channels are mean-downmixed
- any sample rate — linear-resampled to 16 kHz (44.1/48/96 kHz typical)

Malformed or truncated files throw named errors — never garbage audio.

## Bringing your own decoder (MP3, Ogg, …)

Anything that produces PCM can drive a bot. Two official routes:

### 1. Optional MP3 decoder (bundled-optional, no repo dependency)

`mpg123-decoder` is listed under `optionalDependencies` in `tools/bots`. If
it is installed (`pnpm install` covers it), `--file song.mp3` works out of
the box: the bot dynamically imports it at runtime, decodes streaming, and
feeds the same `PcmSource` path. If it is NOT installed, you get a clean
error naming the fix — the repo itself never imports it.

### 2. Your own `PcmSource` module (`--source`)

Write a module whose default export is a factory:

```js
// my-decoder.cjs — (file?: string) => PcmSource
const { MPEGDecoder } = require('mpg123-decoder'); // or anything else

class MySource {
  get frames() { return -1; }              // -1 when length is unknown
  readFrame() { /* return Float32Array(1600) or null at EOS */ }
  close() { /* release decoder resources */ }
}

module.exports = { default: (file) => new MySource(file) };
```

```bash
node tools/bots/example.cjs ws://127.0.0.1:8080/ws bot_… --source ./my-decoder.cjs --file song.mp3
```

**Contract invariants** (what the send path relies on):

- `readFrame()` returns `Float32Array` samples at **16 kHz mono** — the
  QOA encoder and voice pipeline rate (`MULTIRATE.sampleRate`).
- Frames are **1600 samples (100 ms)**; the final frame may be shorter.
- Returns **`null` at end of stream**, stably (repeat calls keep returning
  `null`).
- Sync by design — async/WASM decoders buffer internally and only hand
  ready samples to `readFrame()`.
- `close()` releases resources; it must be safe to call twice.

### Fallback: convert instead of decode

No decoder module? Pre-convert anything to WAV with ffmpeg and use native
playback:

```bash
ffmpeg -i song.mp3 -ar 16000 -ac 1 song.wav
node tools/bots/example.cjs ws://127.0.0.1:8080/ws bot_… --file song.wav
```

## Writing your own bot (QordBot API)

The wiring every voice bot needs lives in [`@qord/bot`](../../packages/bot)
— the example CLI is just a composition over it:

```js
import { QordBot } from '@qord/bot';
import { WavPcmSource, FileByteWindow } from '@qord/bot-media';

const bot = await QordBot.connect({ url: 'ws://<host>:8080/ws', token: 'bot_…' });
console.log(`signed in as ${bot.id.name}#${bot.id.discrim}`);

const frames = await bot.play(new WavPcmSource(new FileByteWindow('song.wav')));
// play(): PUBLISH + CONFIG → timer-driven pump → SPEAKING on/off → UNPUBLISH at EOS
//         resolves with the encoded-frame count; bot.stop() ends it early.

await bot.close(); // idempotent: unpublish + BYE
```

`QordBot` gets right, once, the two traps that historically bit hand-rolled
bots: the **nameless join** (joining with a name suppresses the identity
correction, so rooms never learn `bot=1`) and the **timer-driven pump**
(interval, never rAF — background tabs suspend rAF and would silently stop
the stream for everyone). Options: `sid` (default 7), `room` (default
`general`), `frameMs` (default 100), `speakingAnnouncer` (default on).

`connect()` rejects with a named error when the token is not a bot
(`role !== 'bot'`) — bots are voice-only, and everything downstream relies
on the flag.

## Token hygiene

The CLI takes the `bot_` token as an argument, which makes it visible in
`ps` output — fine for a dev tool (the token is one-time and revocable via
`BOT_REVOKE` / `DELETE /bots/<id>`); dedicated bot processes should read it
from an environment variable or file instead.

## Building the bundle

After touching `example.ts` (or any package it embeds):

```bash
pnpm --filter @qord/bots build
```
