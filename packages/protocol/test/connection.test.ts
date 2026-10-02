// @qord/protocol SfuConnection handshake tests — the handshake must match
// only DIRECT replies (ok/err/ident/claimed); room broadcasts relayed
// mid-handshake (PUBLISHED from a live publisher, RELEASE-cut battery
// finding 2026-09-25) must flow to event handlers, never satisfy a wait.
import { SfuConnection } from '../src/index';
import type { ServerEvent } from '../src/line';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Minimal scripted WebSocket: records sent lines, plays queued server
 * lines on demand. Enough surface for SfuConnection.connect(). */
class FakeSocket {
  sent: string[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  binaryType = '';
  readyState = 1; // OPEN
  queued: string[] = [];
  private openHandler: (() => void) | null = null;
  set onopen(fn: (() => void) | null) {
    this.openHandler = fn;
    if (fn) queueMicrotask(() => fn());
  }
  get onopen(): (() => void) | null {
    return this.openHandler;
  }
  replies: Array<Array<string>> = [];
  send(data: string): void {
    this.sent.push(data.trim());
    const reply = this.replies.shift();
    if (reply) this.server(...reply);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  /** Push server lines and deliver them immediately. */
  server(...lines: string[]): void {
    for (const l of lines) {
      this.queued.push(l);
    }
    this.flush();
  }
  flush(): void {
    const q = this.queued.splice(0);
    for (const l of q) this.onmessage?.({ data: l });
  }
}

async function main(): Promise<number> {
  console.log('SfuConnection handshake:');
  const seenBroadcasts: ServerEvent[] = [];
  const socket = new FakeSocket();
  // JOIN -> OK; then a live publisher's PUBLISHED relay races in before the
  // AUTH OK. The handshake must skip the broadcast and resolve on OK.
  socket.replies = [
    ['OK'],
    ['PUBLISHED name=jingle sid=7 media=audio', 'OK'],
  ];
  const conn = new SfuConnection({
    url: 'ws://fake/ws',
    room: 'general',
    name: 'gate-listener',
    token: 'inv_test',
    socketFactory: () => socket as unknown as WebSocket,
  });
  conn.events.add((ev) => {
    if (ev.kind === 'published') seenBroadcasts.push(ev);
  });
  let joined = false;
  conn.status.add((s) => {
    if (s === 'joined') joined = true;
  });
  let connectError: string | null = null;
  try {
    await conn.connect();
  } catch (e) {
    connectError = e instanceof Error ? e.message : String(e);
  }
  check(connectError === null, `handshake completes despite mid-handshake broadcast (${connectError ?? 'ok'})`);
  check(joined, 'status reaches joined');
  check(seenBroadcasts.length === 1 && seenBroadcasts[0].kind === 'published' && seenBroadcasts[0].sid === 7,
    'PUBLISHED broadcast still delivered to event handlers');
  check(socket.sent.join('|') === 'JOIN general name=gate-listener|AUTH inv_test',
    'handshake sent exactly JOIN then AUTH');

  // --- Backfill burst replay (fresh-install-setup tour finding 2026-10-02):
  // the server's post-AUTH burst (MEMBERS/PRESENCE/PUBS + history) shares
  // the IDENT round-trip; on a fast transport it lands before the UI mounts
  // and subscribes, and a reload or channel switch lost its own member
  // list. Events emitted with no handler attached must replay to every new
  // subscriber.
  {
    const burst = new FakeSocket();
    burst.replies = [
      ['OK'],
      ['OK', 'IDENT user=4 name=mika discrim=2538 role=moderator',
        'MEMBERS names=opa,opa,jukebox,mika,mika',
        'PUBS entries=jukebox:7:audio'],
    ];
    const lateConn = new SfuConnection({
      url: 'ws://fake/ws', room: 'general', name: 'mika', token: 'ses_test',
      socketFactory: () => burst as unknown as WebSocket,
    });
    await lateConn.connect();

    // The UI mounts now — after the whole burst is already on the wire.
    const seen: ServerEvent[] = [];
    lateConn.events.add((ev) => seen.push(ev));
    await new Promise((r) => setTimeout(r, 20)); // replay is deferred
    check(seen.some((ev) => ev.kind === 'members' && ev.names.length === 5),
      'MEMBERS backfill replays to a subscriber that attached after the burst');
    check(seen.some((ev) => ev.kind === 'pubs'), 'PUBS backfill replays too');
    check(seen.some((ev) => ev.kind === 'ident' && ev.role === 'moderator'),
      'IDENT replays as well (identity consumers may attach late)');
  }
  console.log(failures === 0 ? 'CONNECTION TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

Promise.all([main(), relocationTests()]).then(([a, b]) =>
  process.exit(a + b === 0 ? 0 : 1));

async function relocationTests(): Promise<number> {
  let failures = 0;
  const check = (cond: boolean, label: string): void => {
    if (cond) console.log(`  ok  ${label}`);
    else {
      failures++;
      console.log(`FAIL  ${label}`);
    }
  };
  const waitFor = async (cond: () => boolean, label: string): Promise<void> => {
    const deadline = Date.now() + 2000;
    while (!cond() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    check(cond(), label);
  };

  console.log('HOME relocation (reserved seam):');
  const socketA = new FakeSocket();
  socketA.replies = [['OK'], ['OK']];
  const socketB = new FakeSocket();
  socketB.replies = [['OK'], ['OK']];
  const socketC = new FakeSocket();
  socketC.replies = [['OK'], ['OK']];
  const queue = [socketA, socketB, socketC];
  const urls: string[] = [];
  const conn = new SfuConnection({
    url: 'ws://hub.example/ws',
    room: 'general',
    name: 'rene',
    token: 'inv_test',
    socketFactory: (url) => {
      urls.push(url);
      return (queue.shift() ?? new FakeSocket()) as unknown as WebSocket;
    },
  });
  const homeEvents: ServerEvent[] = [];
  const statuses: string[] = [];
  conn.events.add((ev) => {
    if (ev.kind === 'home') homeEvents.push(ev);
  });
  conn.status.add((s) => statuses.push(s));
  await conn.connect();
  check(urls.length === 1, 'initial connect uses the configured url only');

  // https node: ws url derives wss + /ws.
  socketA.server('HOME room=general node=https://node1.example.com');
  await waitFor(() => socketB.sent.length >= 2, 'relocation completes on the new socket');
  check(urls[1] === 'wss://node1.example.com/ws', 'https node derives wss://…/ws');
  check(socketA.readyState === 3, 'old socket closed on relocation');
  check(socketB.sent.join('|') === 'JOIN general name=rene|AUTH inv_test',
    'relocation re-runs JOIN + AUTH with the same identity');
  check(homeEvents.length === 1 && homeEvents[0].kind === 'home' && homeEvents[0].node === 'https://node1.example.com',
    'HOME event still delivered to app handlers');
  check(statuses.filter((s) => s === 'joined').length === 2, 'status reaches joined again');

  // A node url already in ws form with a path passes through untouched.
  socketB.server('HOME room=vc node=ws://node2:9000/relay');
  await waitFor(() => socketC.sent.length >= 2, 'second relocation completes');
  check(urls[2] === 'ws://node2:9000/relay/ws', 'ws node keeps its scheme/path, /ws appended');

  console.log(failures === 0 ? 'RELOCATION TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}
