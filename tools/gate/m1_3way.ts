// M1 gate: 3-way audio fan-out through the SFU at the wire level.
// Three clients using the real @qord/protocol stack: text-room AUTH → TOKEN
// handoff → voice-room join (MEMBERS/PRESENCE/PUBS backfill) → PUBLISH →
// PUBLISHED-driven SUBSCRIBE → media envelopes both ways → SPEAKING relay.
import { SfuConnection, Verbs } from '@qord/protocol';

const WS_URL = 'ws://127.0.0.1:8080/ws';
const TEXT_TOKEN = process.argv[2] ?? '';
const NAMES = ['alice', 'bob', 'carol'];

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

interface Client {
  conn: SfuConnection;
  /** Every event since before connect() — backfill included. */
  log: any[];
  /** The sid the server accepted for our PUBLISH. */
  sid: number;
}

function nextEvent(client: Client, match: (ev: any) => boolean, timeoutMs = 5000): Promise<any> {
  const logged = client.log.find(match);
  if (logged) return Promise.resolve(logged);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error('timed out waiting for event'));
    }, timeoutMs);
    const off = client.conn.events.add((ev) => {
      if (!match(ev)) return;
      clearTimeout(timer);
      off();
      resolve(ev);
    });
  });
}

/** Waits until `count` events matching `match` exist (log + live). */
function collect(client: Client, match: (ev: any) => boolean, count: number, timeoutMs = 5000): Promise<any[]> {
  const take = (): any[] | null => {
    const found = client.log.filter(match);
    return found.length >= count ? found.slice(0, count) : null;
  };
  const ready = take();
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error('timed out collecting events'));
    }, timeoutMs);
    const off = client.conn.events.add((ev) => {
      if (!match(ev)) return;
      const found = take();
      if (!found) return;
      clearTimeout(timer);
      off();
      resolve(found);
    });
  });
}

async function publishAudio(client: Client): Promise<number> {
  // Publisher-chosen sid; retry on collision (the room may hold our pick).
  for (let attempt = 0; attempt < 8; attempt++) {
    const sid = 1 + Math.floor(Math.random() * 250);
    const reply = new Promise<any>((resolve) => {
      const off = client.conn.events.add((ev) => {
        if (ev.kind !== 'ok' && ev.kind !== 'err') return;
        off();
        resolve(ev);
      });
    });
    client.conn.send(Verbs.publish(sid, 'audio'));
    if ((await reply).kind === 'ok') return sid;
  }
  throw new Error('could not allocate a free sid');
}

async function joinVoice(name: string): Promise<Client> {
  // 1. text room: AUTH with the invite token, then TOKEN handoff.
  const text = new SfuConnection({
    url: WS_URL,
    room: 'general',
    name,
    token: TEXT_TOKEN,
  });
  const textClient: Client = { conn: text, log: [] };
  text.events.add((ev) => textClient.log.push(ev));
  await text.connect();

  const tokenEvent = nextEvent(textClient, (ev) => ev.kind === 'token');
  text.send(Verbs.token('vc:gate'));
  const token = (await tokenEvent).token;

  // 2. voice room: collect events from BEFORE connect() so the backfill
  //    (MEMBERS/PRESENCE/PUBS, sent right after AUTH OK) is never missed.
  const voice = new SfuConnection({ url: WS_URL, room: 'vc:gate', name, token });
  const client: Client = { conn: voice, log: [] };
  voice.events.add((ev) => {
    client.log.push(ev);
    if (process.env.GATE_VERBOSE && ev.kind === 'err') console.log(`[${name}] ERR:`, ev.reason);
  });
  await voice.connect();

  // 3. publish our audio stream so others learn our sid.
  client.sid = await publishAudio(client);
  return client;
}

async function main(): Promise<number> {
  console.log('M1 gate: 3-way voice fan-out (wire level)');

  const clients: Client[] = [];
  const received = new Map<string, number>();
  for (const name of NAMES) {
    const client = await joinVoice(name); // sets client.sid via PUBLISH
    clients.push(client);
    received.set(name, 0);
    client.conn.media.add(() => received.set(name, (received.get(name) ?? 0) + 1));
  }

  // Backfill is a point-in-time snapshot: client i sees i+1 names (itself
  // plus everyone who joined before it).
  for (let i = 0; i < NAMES.length; i++) {
    const members = await nextEvent(clients[i]!, (ev) => ev.kind === 'members');
    check(
      members.names.length === i + 1 && NAMES.slice(0, i + 1).every((n) => members.names.includes(n)),
      `${NAMES[i]}: MEMBERS backfill lists self + earlier joiners (got ${members.names.length})`,
    );
  }

  // Everyone learns everyone else's sid via PUBLISHED (2 per client).
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < NAMES.length; i++) {
    // Peers come from live PUBLISHED lines AND the PUBS backfill — the mix
    // differs per join order, but every client must end up with both peers.
    const others = NAMES.filter((n) => n !== NAMES[i]);
    const deadline = Date.now() + 5000;
    let learned = false;
    while (Date.now() < deadline && !learned) {
      const peers = new Set<string>();
      for (const ev of clients[i]!.log) {
        if (ev.kind === 'published' && ev.name !== NAMES[i]) peers.add(`${ev.name}:${ev.sid}`);
        if (ev.kind === 'pubs') {
          for (const entry of ev.entries) {
            if (entry.name !== NAMES[i]) peers.add(`${entry.name}:${entry.sid}`);
          }
        }
      }
      if (others.every((n) => [...peers].some((p) => p.startsWith(`${n}:`)))) {
        for (const peer of peers) {
          clients[i]!.conn.send(Verbs.subscribe(Number(peer.split(':')[1]), 'auto'));
        }
        learned = true;
        check(true, `${NAMES[i]}: learned both peers (PUBLISHED + PUBS) and subscribed`);
      } else {
        await sleep(100);
      }
    }
    if (!learned) check(false, `${NAMES[i]}: learned both peers (PUBLISHED + PUBS) and subscribed`);
  }

  // Small settle so all SUBSCRIBEs are registered server-side.
  await new Promise((r) => setTimeout(r, 300));

  // SPEAKING relay: alice announces, everyone receives with her name.
  const speakingWaits = clients.slice(1).map((client) =>
    nextEvent(client, (ev) => ev.kind === 'speaking' && ev.name === 'alice'),
  );
  clients[0]!.conn.send(Verbs.speaking(true));
  const speakingResults = await Promise.all(speakingWaits).catch(() => null);
  check(speakingResults !== null, 'SPEAKING from alice reaches both peers');

  // Media: 5 audio envelopes each → 10 received per client (2 senders × 5).
  for (let round = 0; round < 5; round++) {
    for (const client of clients) {
      const envelope = new Uint8Array(2 + 20 + 40); // own sid + minimal QOVP
      envelope[0] = client.sid;
      envelope[1] = 1; // audio
      envelope[2] = 0x51; envelope[3] = 0x4f; envelope[4] = 0x56; envelope[5] = 0x50;
      envelope[6] = 0x02;
      envelope[7] = 0x01;
      envelope[2 + 18] = 0; envelope[2 + 19] = 40;
      client.conn.sendMedia(envelope.buffer.slice(0));
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  await new Promise((r) => setTimeout(r, 400));

  for (const name of NAMES) {
    check((received.get(name) ?? 0) === 10, `${name}: received 10 media envelopes (got ${received.get(name)})`);
  }

  for (const client of clients) await client.conn.close();
  console.log(failures === 0 ? '3-WAY GATE GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
