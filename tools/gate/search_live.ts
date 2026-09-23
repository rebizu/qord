// Search live-check helper (message-search_20260923): claims the owner with
// the bootstrap token and mints an invite for a second room so the browser
// pass can verify per-room search isolation. Prints MINTED <token>.
//   node tools/gate/search_live.cjs <boot_token> <room>
import { AuthFlow, webSocketFactory, type AuthStore } from '@qord/protocol';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const BOOT = process.argv[2] ?? '';
const ROOM = process.argv[3] ?? 'gaming';

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

async function main(): Promise<void> {
  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const identity = await auth.claim(BOOT, 'opa', 'general');
  // INVITE_MINT requires a joined, authenticated session — claim alone
  // never joins, so drive the full sequence on this socket, reading one
  // line per step from a queue (JOIN → OK, AUTH → OK/IDENT/backfill…).
  const socket = await webSocketFactory(WS_URL);
  const queue: string[] = [];
  let notify: (() => void) | null = null;
  socket.onLine((line) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    queue.push(trimmed);
    notify?.();
  });
  const readLine = async (timeoutMs = 5000): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    while (queue.length === 0) {
      if (Date.now() > deadline) throw new Error('timed out waiting for a line');
      await new Promise<void>((r) => (notify = r));
      notify = null;
    }
    return queue.shift()!;
  };
  socket.send('JOIN general name=opa');
  await readLine();
  socket.send(`AUTH ${identity.session}`);
  while (true) {
    if ((await readLine()).startsWith('OK')) break; // IDENT + backfill follow
  }
  socket.send(`INVITE_MINT room=${ROOM} uses=5`);
  let reply = '';
  while (true) {
    reply = await readLine();
    if (reply.startsWith('INVITE ') || reply.startsWith('ERR ')) break;
  }
  socket.close();
  if (!reply.startsWith('INVITE ')) throw new Error(`mint failed: ${reply}`);
  console.log(`MINTED ${reply.split(' token=')[1]?.split(' ')[0] ?? ''}`);
}

void main().catch((e) => {
  console.error('mint failed:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
