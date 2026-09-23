// Per-channel permissions live driver (channel-permissions_20260923): a
// scripted member (alice) posts at three checkpoints while the browser
// owner gates the channel and promotes her —
//   t≈0s   post succeeds (room open)
//   t≈12s  post ERRs (browser set posting=admins only)
//   t≈24s  post succeeds (browser promoted alice to room admin)
//   node tools/gate/perms_live.cjs <invite_token>
import { AuthFlow, SfuConnection, Verbs, awaitIdent, webSocketFactory, type AuthStore } from '@qord/protocol';

const WS_URL = process.env.QORD_WS ?? 'ws://127.0.0.1:8080/ws';
const INVITE = process.argv[2] ?? '';

const memoryStore: AuthStore = { get: () => null, set: () => {}, remove: () => {} };

async function main(): Promise<void> {
  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const identity = await auth.claim(INVITE, 'alice', 'general');
  console.log(`ALICE_USER ${identity.user}`);

  const conn = new SfuConnection({ url: WS_URL, room: 'general', name: 'alice', token: identity.session });
  const ident = awaitIdent(conn);
  await conn.connect();
  if ((await ident) === null) throw new Error('auth failed');

  let lastErr = '';
  let sawOwnMsg = 0;
  conn.events.add((ev) => {
    if (ev.kind === 'err') lastErr = ev.reason;
    if (ev.kind === 'msg' && ev.from === 'alice') sawOwnMsg++;
  });
  // History replay (AUTH backfill) replays this account's old messages —
  // let it settle, then zero the counter so posts are counted cleanly.
  await new Promise((r) => setTimeout(r, 1000));
  sawOwnMsg = 0;

  const post = async (text: string): Promise<void> => {
    lastErr = '';
    const before = sawOwnMsg;
    conn.sendMessage(text);
    await new Promise((r) => setTimeout(r, 700));
    if (sawOwnMsg > before) console.log(`POST '${text}' -> OK`);
    else console.log(`POST '${text}' -> ERR ${lastErr}`);
  };

  await post('before the gate');
  console.log('PHASE waiting for browser to gate posting (14s)');
  await new Promise((r) => setTimeout(r, 14000));
  await post('blocked attempt');
  console.log('PHASE waiting for browser to promote alice (14s)');
  await new Promise((r) => setTimeout(r, 14000));
  await post('after promotion');
  console.log('DONE');
  conn.close();
}

void main().catch((e) => {
  console.error('driver failed:', e instanceof Error ? e.message : String(e));
  process.exit(1);
});
