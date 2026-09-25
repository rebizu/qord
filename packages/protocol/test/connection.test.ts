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
  console.log(failures === 0 ? 'CONNECTION TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code === 0 ? 0 : 1));
