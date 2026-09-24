/**
 * Example qord bot (bot-api_20260924): admin mints a bot account (BOT_MINT
 * or POST /bots); this script takes the one-time `bot_` token and streams
 * REAL synthesized audio — a two-tone chord — through the QOV machinery:
 *
 *   synth PCM (16 kHz mono) → QovEncoder.encodeAudio (QOA) → QovStreamSender
 *   audio batching → [u8 sid][u8 audio][QOVP] envelopes → /ws
 *
 * Bots are voice-only: one live audio sid, no chat/video/search/recording.
 * The browser renders the bot as `name [bot]` (JOINED carries bot=1) and
 * decodes the QOA chunks with the pure-TS QoaDecoder (receiver.ts).
 *
 * Demo mode (streams until Ctrl-C):
 *   node tools/bots/example.cjs <ws-url> <bot_token>
 * Gate mode (streams 4 s while a second connection subscribes and counts
 * arriving audio envelopes — the live-gate driver, exit 0 on pass):
 *   node tools/bots/example.cjs <ws-url> <bot_token> --gate <invite_token>
 *
 * Build: esbuild tools/bots/example.ts --bundle --platform=node \
 *          --format=cjs --outfile=tools/bots/example.cjs --log-level=warning
 */
import { SfuConnection, Verbs, awaitIdent, writeMediaEnvelope } from '@qord/protocol';
import { MULTIRATE, computeRms, SpeakingAnnouncer } from '@qord/voice';
import { QovEncoder, QovStreamSender } from '@qord/qov';

const AUDIO_MEDIA_TYPE = 1;
const BOT_SID = 7;
const STREAM_MS = 4000;
/** 100 ms of audio per QOA frame (QOA frames are self-describing). */
const FRAME_MS = 100;
const GATE_MIN_PACKETS = 20;

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Two-tone chord (440 + 660 Hz, gently tapered) — unmistakably a bot. */
function synthFrame(phase: number, samples: number): Float32Array {
  const data = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const t = (phase + i) / MULTIRATE.sampleRate;
    data[i] = 0.12 * Math.sin(2 * Math.PI * 440 * t)
            + 0.08 * Math.sin(2 * Math.PI * 660 * t);
  }
  return data;
}

async function main(): Promise<number> {
  const url = process.argv[2] ?? 'ws://127.0.0.1:8080/ws';
  const botToken = process.argv[3] ?? '';
  const gateMode = process.argv[4] === '--gate';
  const inviteToken = gateMode ? (process.argv[5] ?? '') : '';
  if (!botToken.startsWith('bot_')) {
    console.error('usage: example.cjs <ws-url> <bot_token> [--gate <invite_token>]');
    return 2;
  }
  console.log(`qord example bot → ${url}`);

  // The bot JOINs nameless: pre-AUTH sessions are anonymous, so the AUTH
  // correction announces `JOINED name=… bot=1` (the OIDC-resume pattern).
  // Joining WITH the name would suppress the correction and rooms would
  // never learn the bot flag.
  const bot = new SfuConnection({ url, room: 'general', name: '', token: botToken });
  const ident = awaitIdent(bot);
  await bot.connect();
  const identity = await ident;
  check(identity?.role === 'bot',
    `bot AUTH attaches the bot identity (${identity ? `${identity.name}#${identity.discrim} role=${identity.role}` : 'no IDENT'})`);

  // Voice-only publish: exactly one audio sid, no CONFIG header needed —
  // AUDIO chunks are self-describing (spec §5.3).
  bot.send(Verbs.publish(BOT_SID, 'audio'));

  // Same encoder shape as the browser voice sender (sender.ts), QOA audio
  // instead of WebCodecs opus: channels=1, rate=16 kHz.
  const qov = new QovEncoder(160, 120, 30, 1, 0, 0x10, false, undefined, undefined, 1, MULTIRATE.sampleRate, false, false);
  // CONFIG announcement (clip-editor_20260924): the file header is what
  // makes the audio sid recordable — the recorder refuses headerless sids.
  qov.writeHeader();
  bot.send(Verbs.config(BOT_SID, Buffer.from(qov.headerBytes()).toString('base64')));
  const sender = new QovStreamSender((packet) => bot.sendMedia(writeMediaEnvelope(BOT_SID, AUDIO_MEDIA_TYPE, packet)));
  qov.onChunk = (chunk) => sender.sendChunk(chunk, true);

  const announcer = new SpeakingAnnouncer();
  announcer.feed(false);
  const speakingOn = announcer.feed(true);
  if (speakingOn === 'on') bot.send(Verbs.speaking(true));

  const frameSamples = Math.round((MULTIRATE.sampleRate * FRAME_MS) / 1000);
  let phase = 0;
  let framesSent = 0;
  let windowsFramed = 0;
  const timer = setInterval(() => {
    const pcm = synthFrame(phase, frameSamples);
    phase += frameSamples;
    qov.encodeAudio(pcm, Math.round(phase * (1e6 / MULTIRATE.sampleRate)));
    sender.flushAudioBatch(); // prompt playback beats batching for a bot
    windowsFramed++;
    framesSent++;
  }, FRAME_MS);

  if (!gateMode) {
    console.log('streaming… Ctrl-C to stop');
    await new Promise(() => {}); // demo mode runs until killed
  }

  // Gate mode: a second (invite) connection subscribes to the bot's sid and
  // counts arriving audio envelopes — proves the SFU media path end to end.
  const listener = new SfuConnection({ url, room: 'general', name: 'gate-listener', token: inviteToken });
  await listener.connect();
  const packets: ArrayBuffer[] = [];
  listener.media.add((data) => {
    const u8 = new Uint8Array(data);
    if (u8[0] === BOT_SID && u8[1] === AUDIO_MEDIA_TYPE) packets.push(data);
  });
  listener.send(Verbs.subscribe(BOT_SID, 'auto'));
  await new Promise((r) => setTimeout(r, STREAM_MS));
  clearInterval(timer);
  check(packets.length >= GATE_MIN_PACKETS,
    `listener received ${packets.length} audio envelopes from sid ${BOT_SID} (≥ ${GATE_MIN_PACKETS})`);
  check(framesSent >= STREAM_MS / FRAME_MS - 2, `bot framed ${framesSent} QOA frames`);

  const rms = computeRms(synthFrame(0, frameSamples));
  check(rms > 0.004, `synth audio is audible (rms ${rms.toFixed(3)})`);

  bot.send(Verbs.speaking(false));
  clearInterval(timer);
  await listener.close();
  await bot.close();

  console.log(failures === 0 ? 'BOT GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then((code) => process.exit(code));
