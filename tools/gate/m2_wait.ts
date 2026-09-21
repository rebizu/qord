// M2 gate watcher: exits 0 as soon as any video publication exists in the
// voice room (i.e. a publisher with camera on is present for the gate).
import { SfuConnection } from '@qord/protocol';

const WS_URL = process.argv[2] ?? 'ws://127.0.0.1:8080/ws';
const TEXT_TOKEN = process.argv[3] ?? '';

void (async () => {
  const text = new SfuConnection({ url: WS_URL, room: 'general', name: 'gate-watcher', token: TEXT_TOKEN });
  await text.connect();
  const token = await new Promise<string>((resolve) => {
    const off = text.events.add((ev) => ev.kind === 'token' && (off(), resolve(ev.token)));
    text.send(SFU_TOKEN('vc:general'));
  });
  await text.close();

  const voice = new SfuConnection({ url: WS_URL, room: 'vc:general', name: 'gate-watcher', token });
  const events: any[] = [];
  voice.events.add((ev) => events.push(ev));
  await voice.connect();
  await new Promise((r) => setTimeout(r, 800));

  let found: { name: string; sid: number; rung: number } | null = null;
  for (const ev of events) {
    if (ev.kind === 'pubs') {
      for (const e of ev.entries) {
        if (e.media === 'video' && e.rung === 1) found = { name: e.name, sid: e.sid, rung: 1 };
      }
    }
    if (ev.kind === 'published' && ev.media === 'video' && ev.rung === 1) {
      found = { name: ev.name, sid: ev.sid, rung: 1 };
    }
  }
  await voice.close();
  if (found) {
    console.log(`PUBLISHER ${found.name} sid=${found.sid}`);
    process.exit(0);
  }
  console.log('no video publisher yet');
  process.exit(1);
})();

function SFU_TOKEN(room: string): string {
  return `TOKEN room=${encodeURIComponent(room)}`;
}
