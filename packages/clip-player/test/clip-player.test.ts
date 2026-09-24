// @qord/clip-player tests (inline-clips_20260924 phase 1): the clip-link
// scanner and the framework-free player controller. Node harness, injected
// fetch/decoder — no browser, no real bytes.
import { parseClipLinks, fetchClipMeta, ClipPlayerController } from '../src/index';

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

async function main(): Promise<number> {
  console.log('@qord/clip-player tests');
  scannerTests();
  await metaTests();
  await controllerTests();
  console.log(failures === 0 ? 'CLIP-PLAYER TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code));
