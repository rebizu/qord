// @qord/clip-player tests (inline-clips_20260924 phase 1): the clip-link
// scanner and the framework-free player controller. Node harness, injected
// fetch/decoder — no browser, no real bytes.
import { parseClipLinks, fetchClipMeta, ClipPlayerController, createClipAudioSink, type ClipAudioEvent } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

const ID = 'ABCDEFGH'; // 8-char Crockford-legal (no I/L/O/U)

// --- parseClipLinks
function scannerTests(): void {
  const links = parseClipLinks(`watch this: http://qord.example/c/${ID} now`);
  check(links.length === 1 && links[0] === ID, 'absolute clip link detected');

  const rel = parseClipLinks(`same origin /c/${ID} inside text`);
  check(rel.length === 1 && rel[0] === ID, 'relative /c/ link detected');

  const strict = parseClipLinks(`https://host.example/c/${ID} and http://other.host/c/98765432/ both`);
  check(strict.length === 1 && strict[0] === ID, 'trailing path segments rejected');

  // Wrong id shapes: 9 chars, 7 chars, illegal letters (I L O U), digits ok.
  const ok = parseClipLinks(
    ['/c/ABCDEFGHI', '/c/ABCDEFG', '/c/ILNOUABC', '/c/01234XYZ']
      .map((p) => `http://x.example${p}`)
      .join(' '),
  );
  check(ok.length === 1 && ok[0] === '01234XYZ', 'id grammar enforced (length + Crockford alphabet)');

  const dedup = parseClipLinks(`/c/${ID} then https://x.example/c/${ID} again`);
  check(dedup.length === 1, 'duplicate links deduped');

  const a = '01234XYZ';
  const b = '98765432';
  const multi = parseClipLinks(`two: /c/${a} and /c/${b}`);
  check(multi.length === 2 && multi[0] === a && multi[1] === b, 'multiple links keep occurrence order');

  check(parseClipLinks('no links here').length === 0, 'plain text yields nothing');
  check(parseClipLinks('/clips/ABCDEFGH/bytes').length === 0, 'other /clips paths are not clip links');
  check(parseClipLinks('see http://x.example/cdn/ABCDEFGH.png').length === 0, 'non-/c paths rejected');
}

// --- fetchClipMeta (injected fetch)
function fetchStub(status: number, payload: unknown, jsonThrows = false): typeof fetch {
  return (async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (jsonThrows) throw new Error('bad json');
      return payload;
    },
  })) as unknown as typeof fetch;
}

async function metaTests(): Promise<void> {
  const meta = await fetchClipMeta(
    fetchStub(200, { room: 'general', createdAt: 5, durationMs: 3400, sizeBytes: 58 }),
    ID,
  );
  check(meta !== null && meta.durationMs === 3400, 'meta loads from the public endpoint');
  check((await fetchClipMeta(fetchStub(404, {}), ID)) === null, '404 → null (deleted/revoked)');
  check((await fetchClipMeta(fetchStub(500, {}, true), ID)) === null, 'non-JSON/error body → null');
}

// --- ClipPlayerController: state machine over an injected decoder factory.
interface FakeDecoder {
  frameCount: number;
  buildIndex: (deep: boolean) => Promise<void>;
  getHeader: () => { width: number; height: number; audioChannels: number; audioRate: number } | null;
  decodeFrame: () => Promise<{ pixels: Uint8ClampedArray } | null>;
}

const dummySource = {
  init: async () => true,
  getSize: () => 0,
  read: async () => new Uint8Array(0),
  isAvailable: () => true,
  getLoadedSize: () => 0,
  isComplete: () => true,
};

function fakeDecoder(frames: number): FakeDecoder {
  return {
    frameCount: frames,
    buildIndex: async () => {},
    getHeader: () => ({ width: 160, height: 120, audioChannels: 0, audioRate: 0 }),
    decodeFrame: async () => ({ pixels: new Uint8ClampedArray(4) }),
  };
}

function makeController(frames = 5) {
  const states: string[] = [];
  const controller = new ClipPlayerController({
    shareId: ID,
    fetch: fetchStub(200, { room: 'general', createdAt: 1, durationMs: 500, sizeBytes: 10 }),
    createSource: () => dummySource,
    createDecoder: () => Promise.resolve(fakeDecoder(frames) as never),
    onState: (s) => states.push(s),
  });
  return { controller, states };
}

async function controllerTests(): Promise<void> {
  {
    const { controller, states } = makeController();
    const ok = await controller.load();
    check(ok, 'load succeeds against a good clip');
    check(controller.state === 'ready', 'state ready after load');
    check(states.includes('loading') && states.includes('ready'), 'loading → ready transitions observed');
    check(controller.frameCount === 5, 'frame count from the decoder');
  }
  {
    const missing = new ClipPlayerController({
      shareId: ID,
      fetch: fetchStub(404, {}),
      createSource: () => dummySource,
      createDecoder: () => Promise.resolve(fakeDecoder(3) as never),
      onState: () => {},
    });
    check(!(await missing.load()), 'load fails for a deleted clip');
    check(missing.state === 'missing', 'state missing on 404');
  }
  {
    // Play/pause/seek: the ticker runs on setTimeout — observe the cursor
    // advancing under play, held by pause, moved by seek.
    const { controller } = makeController(200); // long enough to not end early
    await controller.load();
    controller.play();
    check(controller.state === 'playing', 'play starts the ticker');
    await new Promise((r) => setTimeout(r, 120));
    const duringPlay = controller.frameIndex;
    controller.pause();
    const held = controller.frameIndex;
    await new Promise((r) => setTimeout(r, 80));
    check(controller.state === 'ready', 'pause returns to ready');
    check(controller.frameIndex === held, 'pause holds the frame cursor');
    check(duringPlay > 0, `frames advanced during play (${duringPlay})`);

    controller.seekFrame(150);
    check(controller.frameIndex === 150, 'seek moves the cursor');
    check(controller.state === 'ready', 'seek pauses (existing players pause on scrub)');
  }
  {
    // End of stream: the ticker stops on the last frame; play() again replays.
    const { controller } = makeController(3);
    await controller.load();
    controller.play();
    await new Promise((r) => setTimeout(r, 300));
    check(controller.frameIndex === 2, 'playback stops on the last frame');
    controller.play();
    await new Promise((r) => setTimeout(r, 60));
    check(controller.frameIndex < 2, 'replay restarts from the top');
    controller.pause();
  }
}

// --- mixed-file audio (mixed-recordings_20260925): the plan builds from
// AUDIO chunks in the stats, fires in file order as the playhead crosses
// them, and stays silent while paused.
function audioChunkHeader(flags: number, tsUs: number): Uint8Array {
  const head = new Uint8Array(10);
  head[0] = 0x10; // AUDIO
  head[1] = flags;
  const dv = new DataView(head.buffer);
  dv.setUint32(2, 4, false); // payload size
  dv.setUint32(6, tsUs, false);
  return head;
}

function mixedDecoder(): {
  decoder: unknown;
  source: { init: () => Promise<boolean>; read: (o: number, l: number) => Promise<Uint8Array> };
} {
  const audioTs = [50_000, 150_000, 250_000];
  const offsets = [100, 200, 300];
  const read = async (o: number, l: number): Promise<Uint8Array> => {
    const at = offsets.indexOf(o);
    if (at >= 0 && l === 10) return audioChunkHeader(0, audioTs[at]!);
    if (at >= 0) return new Uint8Array(l); // payload
    return new Uint8Array(l);
  };
  const decoder = {
    frameCount: 6,
    buildIndex: async () => {},
    getHeader: () => ({ width: 160, height: 120, audioChannels: 1, audioRate: 16_000 }),
    decodeFrame: async (index: number) => ({
      pixels: new Uint8ClampedArray(4),
      timestamp: index * 100_000,
    }),
    getFileStats: () => ({
      chunks: [
        { offset: 100, size: 14, timestamp: 50_000, type: 0x10 },
        { offset: 0, size: 10, timestamp: 100_000, type: 0x01 },
        { offset: 200, size: 14, timestamp: 150_000, type: 0x10 },
        { offset: 0, size: 10, timestamp: 200_000, type: 0x02 },
        { offset: 300, size: 14, timestamp: 250_000, type: 0x10 },
        { offset: 0, size: 10, timestamp: 300_000, type: 0x02 },
      ],
    }),
  };
  return { decoder, source: { init: async () => true, read } };
}

async function mixedAudioTests(): Promise<void> {
  {
    const { decoder, source } = mixedDecoder();
    const events: ClipAudioEvent[] = [];
    const controller = new ClipPlayerController({
      shareId: ID,
      fetch: fetchStub(200, { room: 'general', createdAt: 1, durationMs: 600, sizeBytes: 10 }),
      createSource: () => source as never,
      createDecoder: () => Promise.resolve(decoder as never),
      onAudio: (e) => events.push(e),
      onState: () => {},
      tickMs: 5,
    });
    await controller.load();
    check(events.length === 0, 'load/first-paint stays silent');
    controller.play();
    await new Promise((r) => setTimeout(r, 200));
    controller.pause();
    check(events.length === 3, `all audio chunks fired across the play (${events.length})`);
    check(events.every((e, i) => e.timestampUs === [50_000, 150_000, 250_000][i]),
      'audio fires in file order');
    check(events.every((e) => e.rate === 16_000 && e.flags === 0 && e.payload.length === 4),
      'events carry flags, payload, and the header rate');
  }
  {
    // Seek forward: skipped audio never fires on resume.
    const { decoder, source } = mixedDecoder();
    const events: ClipAudioEvent[] = [];
    const controller = new ClipPlayerController({
      shareId: ID,
      fetch: fetchStub(200, { room: 'general', createdAt: 1, durationMs: 600, sizeBytes: 10 }),
      createSource: () => source as never,
      createDecoder: () => Promise.resolve(decoder as never),
      onAudio: (e) => events.push(e),
      onState: () => {},
      tickMs: 5,
    });
    await controller.load();
    controller.seekFrame(2); // 200_000 µs — the first two audio chunks are behind
    controller.play();
    await new Promise((r) => setTimeout(r, 200));
    controller.pause();
    check(events.length === 1 && events[0]!.timestampUs === 250_000,
      `seek skips earlier audio (${events.length} fired)`);
  }
  {
    // Node sink: no AudioContext — events count, nothing throws.
    const sink = createClipAudioSink();
    sink.handle({ timestampUs: 0, flags: 0, payload: new Uint8Array(4), rate: 16_000 });
    sink.handle({ timestampUs: 1, flags: 1, payload: new Uint8Array(4), rate: 48_000 });
    sink.reset();
    check(sink.handled === 2, 'node sink counts handled events without WebAudio');
  }
}

async function main(): Promise<number> {
  console.log('@qord/clip-player tests');
  scannerTests();
  await metaTests();
  await controllerTests();
  await mixedAudioTests();
  console.log(failures === 0 ? 'CLIP-PLAYER TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code));
