# Bot development guide

Everything you need to build a bot for qord — a machine account that
joins a room and publishes audio (optionally with generated video).
qord ships a TypeScript library that handles the whole handshake, an
audio-source seam for your content, and a reference CLI.

- Library: [`packages/bot`](../packages/bot) (`@qord/bot`)
- Audio sources: [`packages/bot-media`](../packages/bot-media) (`@qord/bot-media`)
- Reference CLI: [`tools/bots/example.ts`](../tools/bots/example.ts)

## 1. What a bot is (and is not)

A bot is an **account**: `name#1234` with role `bot`, created by an
admin and tied to **one room**. It authenticates with a revocable
`bot_` token (stored server-side as a hash, shown **once** at mint).
Bots appear in participant lists with a `[bot]` tag and a speaking
ring like any member.

Bots are **voice-only publishers**, enforced server-side at the wire
(`ERR "bots are voice-only"` — never a disconnect): no chat messages,
no search, no starting recordings, no video-kind publishes, no admin
verbs. Publishing audio — optionally carrying generated video frames
inside those packets — is exactly what they're for.

## 2. Minting a bot

Either over the wire (any owner/admin, on an authenticated socket):

```
BOT_MINT name=musicbot room=general
→ BOT id=7 name=musicbot discrim=4231 room=general token=bot_…
```

or over HTTP with an admin session token:

```bash
curl -X POST "http://your.host/bots?token=<admin ses_>&name=musicbot&room=general"
curl "http://your.host/bots?token=<admin ses_>"                    # list — never includes tokens
curl -X DELETE "http://your.host/bots/7?token=<admin ses_>"        # revoke
```

Revocation (`BOT_REVOKE id=` / `DELETE /bots/{id}`) kills the token
for every future AUTH; ids are the **account** id everywhere. Save the
token at mint time — it is never shown again. A fresh database reset
is the only way to recover a lost one.

## 3. The fast path: `@qord/bot`

```bash
pnpm add @qord/bot @qord/bot-media
```

```ts
import { QordBot } from '@qord/bot';
import { WavPcmSource } from '@qord/bot-media';

const bot = await QordBot.connect({
  url: 'ws://your.host/ws',
  token: 'bot_…',            // one-time token from the mint
  room: 'general',           // default; must match the minted room
  sid: 7,                    // media sid (default 7)
  frameMs: 100,              // audio frame cadence (default 100 ms)
});

const frames = await bot.play(new WavPcmSource('song.wav'));
console.log(`played ${frames} frames`);
await bot.close();
```

`QordBot.connect` performs the whole room dance: a **nameless join**
(the AUTH then announces `JOINED name=… bot=1` to the room — the
correction is how rooms learn the `[bot]` flag), multi-token auth, the
audio PUBLISH + CONFIG for your sid, a timer-driven frame pump
(never rAF — background tabs stall rAF and would stop the stream for
everyone), a speaking announcer that lights your ring while audio
plays, and an unpublish when the source ends (EOS). `bot.id` carries
the resolved identity; `bot.close()` is idempotent.

Options: `url`, `token`, `room`, `sid` (default 7), `frameMs`
(default 100 = 1600 samples at 16 kHz), `speakingAnnouncer`
(default on), and `socketFactory` for tests.

## 4. Audio content: the `PcmSource` seam

The library pulls audio from anything that satisfies `PcmSource`:

```ts
interface PcmSource {
  /** Total frames readFrame() will yield, or -1 when unknown. */
  readonly frames: number;
  /** Exactly FRAME_SAMPLES float32 samples, or a shorter final frame.
   *  null once exhausted (stably). Sync by design — async decoders
   *  buffer internally. */
  readFrame(): Float32Array | null;
  /** Release underlying resources; safe to call twice. */
  close(): void;
}
```

Frames are **mono float32 at 16 kHz** (`PCM_SOURCE_RATE`), in a fixed
sample-count cadence (`FRAME_SAMPLES` from `@qord/bot-media`). The
built-ins cover files; anything else is a small class:

| Source | Use |
|---|---|
| `SynthSource` (example bot) | generated tones — the dogfood default |
| `WavPcmSource` | native streaming WAV reader (PCM 8/16/24-bit, downmix + resample to 16 kHz) |
| `mpg123-decoder` package | MP3 — an **optional** dependency; install it in your own bot |
| your package | any decoder whose default export is `(file?: string) => PcmSource` |

Resample your content to 16 kHz mono (or wrap it in a
`LinearResampler` like the WAV reader does). Length is known via
`frames` (−1 for endless/live sources).

## 5. Mixed mode: audio with generated video

`bot.playMixed(source, video)` publishes **one sid** carrying both:
the mic-shaped audio frames interleaved with video frames. Bots are
voice-only, so the sid is published as audio — the video rides inside
the packets, which the SFU routes and records envelope-only, never
looking inside. Viewers' browsers route on the per-packet media type,
so the bot's picture appears as a normal camera tile.

`playMixed` flushes the pending audio batch before any video chunk so
frame ids stay ordered. Video is generated by your own frame source
(see `generatedMixedVideo` in the example bot for the pattern).

## 6. Running the reference CLI

```bash
pnpm --filter @qord/bots build
node tools/bots/example.cjs <ws-url> <bot_token> [options]
```

| Option | Meaning |
|---|---|
| *(none)* | built-in two-tone synth |
| `--file song.wav` | native WAV (or MP3 with the optional decoder) |
| `--source <module>` | any installed decoder package |
| `--mixed [song.wav]` | audio + generated video on one sid |
| `--room vc:general` | join the voice room of a chat channel instead of `general` |
| `--gate <invite>` | self-test: subscribe a listener and count envelopes, exit 0 on pass |

`--room vc:<channel>` matters when the audience is in a voice channel:
the web client joins `vc:<chat room>`, so a bot that plays into
`general` is heard only by raw wire listeners. The minted room must
match (`BOT_MINT name=… room=vc:general`).

## 7. The raw wire (any language)

No library needed — the protocol is text lines over a WebSocket plus
length-prefixed media envelopes (see
[PROTOCOL.md](PROTOCOL.md) for framing). The bot handshake:

```
JOIN general            → OK          # nameless: rooms learn bot=1 from the AUTH correction
AUTH bot_…              → OK          # resolves the bot account, announces JOINED name=… bot=1
PUBLISH 7 audio         → OK
CONFIG sid=7 data=<base64 QOV header> → OK   # so subscribers/recorder can decode
<binary envelopes: [sid u8][mediaType u8][QOVP payload]…>
EOS sid=7               → unpublished when the source ends
```

Enforce-your-own cadence with a timer (100 ms frames), announce
`SPEAKING state=on|off` around audible stretches for the ring, and
note the two multi-token rules: AUTH **session-or-bot first**, then a
room token for `vc:` rooms (`ERR not a member` on the session AUTH is
expected — it keeps the identity for the follow-up grant).

## 8. Testing and ops

- **Gate mode**: `--gate <invite_token>` makes the example CLI verify
  its own stream end-to-end (subscribes a listener, counts audio and
  video envelopes, exit 0 on pass) — use it as a smoke test after
  deploying.
- **Recordings**: bots recording through `rec session` produce
  per-sid `.qov` files that decode like any other (mixed bot files
  carry their video inside).
- **Revocation** is immediate and global: the next AUTH refuses.
  The account row stays (moderation history intact).
- **Enforcement recap**: video-kind PUBLISH, chat, search, reactions,
  recordings and admin verbs refuse bots; everything voice is fair
  game.
