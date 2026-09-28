// Mixed live gate (mixed-recordings_20260925 phase 2): a REAL server, a REAL
// recording of the bot's --mixed sid, and a standalone decode of the file.
// The bootstrap-claimed owner mints the bot + invites, the example bot
// streams 4 s of generated video + WAV audio on ONE sid (its own --gate
// counts both envelope kinds and exits 0), the owner records a second run
// mid-stream (RECORD_START needs the sid live), and the file decodes
// standalone with both media present.
//
// Run against a FRESH server (bootstrap token unspent):
//   cd server/Qord.Sfu && QORD_DB=/tmp/qord-mixed.db QORD_RECORDINGS=/tmp/qord-mixed-recs dotnet run
//   esbuild tools/gate/mixed_record.ts --bundle --platform=node --format=cjs \
//     --outfile=tools/gate/mixed_record.cjs --log-level=warning
//   node tools/gate/mixed_record.cjs <boot_token>
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { AuthFlow, webSocketFactory, type AuthStore } from '@qord/protocol';
import { checkMixedDecodes } from './mixed_decode';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const HTTP_BASE = WS_URL.replace('ws://', 'http://').replace('/ws', '');
const BOOT_TOKEN = process.argv[2] ?? '';
const WAV_PATH = '/tmp/gate-song.wav';
const MIN_FRAMES = 15; // 4 s stream minus the pre-record head and stop slack

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

/** Writes a 6 s 440 Hz sine WAV (16 kHz mono s16) — the mixed audio source. */
function writeGateWav(): void {
  const rate = 16_000;
  const seconds = 6;
  const samples = rate * seconds;
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(9000 * Math.sin((2 * Math.PI * 440 * i) / rate));
    pcm.writeInt16LE(v, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(WAV_PATH, Buffer.concat([header, pcm]));
}

/** Minimal raw control-line connection — mint/record verbs have no parsed
 * event kinds, so the driver reads raw lines (sessions_live precedent). */
class RawControl {
  private ws: WebSocket;
  private buffer = '';
  private waiters: Array<{ prefix: RegExp; resolve: (line: string) => void }> = [];
  private seen: string[] = [];

  private constructor() {
    this.ws = new WebSocket(WS_URL);
  }

  static open(): Promise<RawControl> {
    const conn = new RawControl();
    return new Promise((resolve, reject) => {
      conn.ws.onopen = () => resolve(conn);
      conn.ws.onerror = () => reject(new Error('raw control connect failed'));
    });
  }

  send(line: string): void {
    this.ws.send(line + '\n');
  }

  /** Resolves with the first line matching `prefix` (scans backlog first);
   * the matched line is consumed so a later expect can't re-match it. */
  expect(prefix: RegExp, ms = 8000): Promise<string> {
    const backlogAt = this.seen.findIndex((l) => prefix.test(l));
    if (backlogAt >= 0) return Promise.resolve(this.seen.splice(backlogAt, 1)[0]!);
    return new Promise((resolve, reject) => {
      const waiter = { prefix, resolve };
      this.waiters.push(waiter);
      setTimeout(() => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`timeout waiting for ${prefix}`));
      }, ms);
    });
  }

  /** Drops the backlog so later `expect` calls only match fresh lines. */
  forget(): void {
    this.seen = [];
  }

  /** Wires the message pump; call once after handlers are registered. */
  start(): void {
    this.ws.onmessage = (ev) => {
      this.buffer += String(ev.data);
      let at: number;
      while ((at = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (!line) continue;
        this.seen.push(line);
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i]!.prefix.test(line)) {
            const [w] = this.waiters.splice(i, 1);
            // Consume: a resolved waiter's line must not re-match a later
            // expect's backlog scan.
            const at = this.seen.indexOf(line);
            if (at >= 0) this.seen.splice(at, 1);
            w!.resolve(line);
            break;
          }
        }
      }
    };
  }
}

async function main(): Promise<number> {
  console.log('Mixed live gate: bot --mixed → real recording → standalone decode');
  writeGateWav();

  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await auth.claim(BOOT_TOKEN, 'opa', 'general');
  check(owner.session.startsWith('ses_'), 'bootstrap claim returns an owner session');

  const conn = await RawControl.open();
  conn.start();
  conn.send('JOIN general name=opa');
  conn.send(`AUTH ${owner.session}`);
  await conn.expect(/^OK/);
  await conn.expect(/^IDENT/);

  conn.send('BOT_MINT name=mixer room=general');
  const botLine = await conn.expect(/^BOT id=/);
  const botToken = / token=(\S+)/.exec(botLine)?.[1] ?? '';
  check(botToken.startsWith('bot_'), 'BOT_MINT minted a bot token');

  conn.send('INVITE_MINT room=general uses=1');
  const invite1 = / token=(\S+)/.exec(await conn.expect(/^INVITE /))?.[1] ?? '';
  conn.send('INVITE_MINT room=general uses=1');
  const invite2 = / token=(\S+)/.exec(await conn.expect(/^INVITE /))?.[1] ?? '';
  check(invite1.startsWith('inv_') || invite1.startsWith('tok_'), 'first invite minted');
  check(invite2.startsWith('inv_') || invite2.startsWith('tok_'), 'second invite minted');

  // Run 1: the example bot's own --gate proves both envelope kinds arrive;
  // its exit code is the first half of the gate.
  const example = spawnSync('node', [
    'tools/bots/example.cjs', WS_URL, botToken,
    '--mixed', WAV_PATH, '--gate', invite1,
  ], { encoding: 'utf8' });
  console.log(example.stdout.trim().split('\n').map((l) => `    | ${l}`).join('\n'));
  if (example.stderr.trim()) console.log(`    ! ${example.stderr.trim()}`);
  check(example.status === 0, `example bot --mixed --gate exits 0 (got ${example.status})`);

  // Run 2: recorded. RECORD_START needs the sid live (CONFIG seen), so the
  // bot spawns first and the owner records once PUBLISHED announces sid 7.
  const bot2 = spawn('node', [
    'tools/bots/example.cjs', WS_URL, botToken,
    '--mixed', WAV_PATH, '--gate', invite2,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  conn.forget(); // run 1's PUBLISHED/RECORDING lines must not match here
  let bot2Out = '';
  bot2.stdout!.on('data', (d) => { bot2Out += String(d); });
  bot2.stderr!.on('data', (d) => { bot2Out += String(d); });
  await conn.expect(/PUBLISHED name=mixer sid=7 /, 10_000);
  // PUBLISHED can race the CONFIG line (both fire at publish time) — give
  // the header a moment to land before RECORD_START demands it.
  await new Promise((r) => setTimeout(r, 500));
  conn.send('RECORD_START sid=7');
  const startedLine = await conn.expect(/RECORDING rec=\d+ sid=7 state=started|^ERR /)
    .then((l) => {
      if (l.startsWith('ERR')) {
        console.log(`    recent lines: ${[''].concat((conn as unknown as { seen: string[] }).seen.slice(-12)).join('\n    | ')}`);
        throw new Error(`RECORD_START refused: ${l}\n    bot2 output:\n${bot2Out.split('\n').map((x) => `    | ${x}`).join('\n')}`);
      }
      return l;
    });
  const recId = Number(/rec=(\d+)/.exec(startedLine)?.[1]);
  check(Number.isInteger(recId) && recId > 0, `RECORD_START opened recording ${recId}`);
  const bot2Code: number = await new Promise((resolve) => bot2.on('exit', resolve));
  check(bot2Code === 0, `recorded mixed run exits 0 (got ${bot2Code})\n${bot2Out.split('\n').map((l) => `    | ${l}`).join('\n')}`);
  conn.send('RECORD_STOP sid=7');
  await conn.expect(new RegExp(`RECORDING rec=${recId} sid=7 state=stopped`));
  check(true, 'RECORD_STOP finalized the recording');

  // Serve + decode the recorded mixed file exactly like the browser will.
  const res = await fetch(`${HTTP_BASE}/recordings/${recId}?token=${owner.session}`);
  check(res.status === 200, `member token fetches recording ${recId}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await checkMixedDecodes(bytes, { minFrames: MIN_FRAMES });

  console.log(failures === 0 ? 'MIXED LIVE GATE GREEN' : `${failures} FAILURES`);
  return failures;
}

void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('mixed gate failed:', e instanceof Error ? e.message : String(e));
    process.exit(1);
  },
);
