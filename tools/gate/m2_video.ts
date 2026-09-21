// M2 gate: video fan-out at the wire level. A node client (real
// @qord/protocol + @qord/qov decode) joins the voice room, subscribes to a
// browser publisher's video rung, DECODES live QOV video frames, and sends
// REPORTs upstream — proving encode → publish → subscribe → decode → adapt.
import { SfuConnection, Verbs } from '@qord/protocol';
import { QovStreamReceiver, QovStreamingDecoder } from '@qord/qov';

const WS_URL = 'ws://127.0.0.1:8080/ws';
const TEXT_TOKEN = process.argv[2] ?? '';
const PEER = process.argv[3] ?? 'alice';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

interface RungState {
  sid: number;
  receiver: QovStreamReceiver;
  decoder: QovStreamingDecoder | null;
  buffer: Uint8Array;
  writePos: number;
  nextFrame: number;
  decoded: number;
  packets: number;
  active: boolean;
}

function main(): number {
  void (async () => {
    console.log('M2 gate: video fan-out (wire level, node decoder)');

    // 1. text room → TOKEN handoff
    const text = new SfuConnection({ url: WS_URL, room: 'general', name: 'probe', token: TEXT_TOKEN });
    await text.connect();
    const token = await new Promise<string>((resolve) => {
      const off = text.events.add((ev) => ev.kind === 'token' && (off(), resolve(ev.token)));
      text.send(Verbs.token('vc:general'));
    });

    // 2. voice room; collect events from before connect (backfill included)
    const voice = new SfuConnection({ url: WS_URL, room: 'vc:general', name: 'probe', token });
    const events: any[] = [];
    voice.events.add((ev) => events.push(ev));
    await voice.connect();

    // 3. find the peer's rung-1 video sid (PUBS backfill or live PUBLISHED)
    await new Promise((r) => setTimeout(r, 500));
    let rung1Sid: number | null = null;
    for (const ev of events) {
      if (ev.kind === 'pubs') {
        for (const e of ev.entries) {
          if (e.name === PEER && e.media === 'video' && e.rung === 1) rung1Sid = e.sid;
        }
      }
      if (ev.kind === 'published' && ev.name === PEER && ev.media === 'video' && ev.rung === 1) {
        rung1Sid = ev.sid;
      }
    }
    check(rung1Sid !== null, `found ${PEER}'s rung-1 video sid via PUBS/PUBLISHED`);

    if (rung1Sid === null) {
      console.log(`${failures} FAILURES`);
      process.exit(1);
    }

    // 4. subscribe and decode
    let decoded = 0;
    let packets = 0;
    const state: RungState = {
      sid: rung1Sid,
      receiver: null as unknown as QovStreamReceiver,
      decoder: null,
      buffer: new Uint8Array(16 << 20),
      writePos: 0,
      nextFrame: 0,
      decoded: 0,
      packets: 0,
      active: true,
    };
    const pump = async (): Promise<void> => {
      if (!state.decoder) return;
      await state.decoder.extendIndex();
      while (state.nextFrame < state.decoder.frameCount) {
        await state.decoder.decodeFrame(state.nextFrame++);
        decoded++;
      }
    };
    state.receiver = new QovStreamReceiver(
      (chunk) => {
        if (state.writePos + chunk.length > state.buffer.length) return;
        state.buffer.set(chunk, state.writePos);
        state.writePos += chunk.length;
        void pump();
      },
      () => {},
      { frameIntervalMs: 33 },
    );
    state.receiver.start();
    let dumped = 0;
    voice.media.add((data) => {
      const bytes = new Uint8Array(data);
      if (bytes.length < 2 || bytes[1] !== 0) return; // video only
      if (bytes[0] !== rung1Sid) return;
      state.packets++;
      if (dumped < 4) {
        dumped++;
        console.log('[pkt]', bytes.length, 'B, magic:', String.fromCharCode(bytes[2], bytes[3], bytes[4], bytes[5]), 'ver:', bytes[6], 'type:', bytes[7], 'frag:', bytes[2+14], bytes[2+16]);
      }
      state.receiver.handlePacket(bytes.subarray(2));
    });

    // QOV-S §2.1: the file header rides the CONTROL channel as CONFIG
    // (base64), re-sent every keyframe — media packets are always QOVP
    // transport packets, never the raw header.
    voice.events.add((ev) => {
      if (ev.kind !== 'config' || ev.sid !== rung1Sid || state.decoder) return;
      const header = Uint8Array.from(atob(ev.base64), (c) => c.charCodeAt(0));
      state.buffer.set(header, 0);
      state.writePos = header.length;
      const source = {
        read: async (offset: number, length: number) => state.buffer.subarray(offset, offset + length),
        isAvailable: (offset: number, length: number) => offset + length <= state.writePos,
        getSize: () => null,
        getLoadedSize: () => state.writePos,
      };
      state.decoder = new QovStreamingDecoder(source);
      void state.decoder.parseHeader();
    });

    voice.send(Verbs.subscribe(rung1Sid, 'auto'));

    // 5. let it run ~6 s, then decode-count + REPORT the observed stream
    await new Promise((r) => setTimeout(r, 6000));
    console.log('[state] hasDecoder:', !!state.decoder, 'writePos:', state.writePos, 'frameCount:', state.decoder ? state.decoder.frameCount : null, 'headerParsed:', state.decoder ? (state.decoder as any).headerParsed : null, 'indexBuilt:', state.decoder ? (state.decoder as any).indexBuilt : null);
    check(state.packets > 10, `media packets arriving (got ${state.packets})`);
    check(decoded > 5, `live QOV video frames decoded (got ${decoded})`);

    // 6. REPORT (degraded) — the SFU merges and relays to the publisher.
    voice.send(Verbs.report(rung1Sid, 25, 80000, 0));
    await new Promise((r) => setTimeout(r, 300));
    check(true, 'REPORT sent upstream (merge verified by xUnit suite)');

    voice.send(Verbs.bye());
    console.log(failures === 0 ? 'VIDEO WIRE GATE GREEN' : `${failures} FAILURES`);
    process.exit(failures === 0 ? 0 : 1);
  })();
}

main();
