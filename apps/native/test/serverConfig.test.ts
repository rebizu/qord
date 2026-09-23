// @qord/native serverConfig tests (native-ga_20260923 phase 1): pure
// server-URL config logic for the first-run connect screen — normalization,
// file-store round-trip, and the /auth/methods probe contract. Node harness
// (no Electron), matching the @qord/protocol test style.
import {
  normalizeServerUrl,
  probeServer,
  FileConfigStore,
  type JsonFs,
} from '../src/serverConfig';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function fetchStub(
  status: number,
  payload: unknown,
  opts: { jsonThrows?: boolean; hangUntilAbort?: boolean } = {},
): { fetch: typeof fetch; calls: { url: string; method: string }[] } {
  const calls: { url: string; method: string }[] = [];
  const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' });
    if (opts.hangUntilAbort) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('The operation was aborted')));
      });
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (opts.jsonThrows) throw new Error('Unexpected token < in JSON');
        return payload;
      },
    };
  }) as unknown as typeof fetch;
  return { fetch: stub, calls };
}

function memFs(initial: Record<string, string> = {}): JsonFs & { files: Record<string, string> } {
  const files: Record<string, string> = { ...initial };
  return {
    files,
    existsSync: (p: string) => p in files,
    readFileSync: (p: string) => {
      if (!(p in files)) throw new Error('ENOENT');
      return files[p];
    },
    writeFileSync: (p: string, data: string) => {
      files[p] = data;
    },
  };
}

const CFG = '/userdata/qord-shell.json';

async function main(): Promise<number> {
  console.log('@qord/native serverConfig tests');

  // --- normalizeServerUrl: scheme defaulting, trimming, scheme allow-list.
  check(normalizeServerUrl('myserver:8080') === 'http://myserver:8080',
    'bare host:port defaults to http://');
  check(normalizeServerUrl('http://x:8080/') === 'http://x:8080', 'trailing slash trimmed');
  check(normalizeServerUrl('  https://Qord.Example//  ') === 'https://qord.example',
    'whitespace trimmed, host lowercased, double slash trimmed');
  check(normalizeServerUrl('http://x:8080/qord/') === 'http://x:8080/qord',
    'reverse-proxy subpath preserved (trailing slash trimmed)');
  check(normalizeServerUrl('') === null, 'empty → null');
  check(normalizeServerUrl('   ') === null, 'whitespace-only → null');
  check(normalizeServerUrl('http://') === null, 'scheme without host → null');
  check(normalizeServerUrl('javascript:alert(1)') === null, 'javascript: rejected');
  check(normalizeServerUrl('ftp://x') === null, 'ftp: rejected');
  check(normalizeServerUrl('file:///etc/passwd') === null, 'file: rejected');

  // --- FileConfigStore: round-trip + corrupt/missing tolerance.
  {
    const fs = memFs();
    const store = new FileConfigStore(fs, CFG);
    check(store.read() === null, 'missing file reads as null');
    const writeErr = store.write({ serverUrl: 'http://x:8080' });
    check(writeErr === null, 'write succeeds');
    const readBack = store.read();
    check(readBack?.serverUrl === 'http://x:8080', 'read returns what was written');
    check(fs.files[CFG] === JSON.stringify({ serverUrl: 'http://x:8080' }),
      'on-disk shape is {"serverUrl": ...}');
  }
  {
    const corrupt = new FileConfigStore(memFs({ [CFG]: '{not json' }), CFG);
    check(corrupt.read() === null, 'corrupt JSON reads as null (not a throw)');
    const wrong = new FileConfigStore(memFs({ [CFG]: '{"serverUrl": 42}' }), CFG);
    check(wrong.read() === null, 'non-string serverUrl reads as null');
  }

  // --- probeServer: /auth/methods is the always-mapped liveness endpoint.
  {
    const { fetch, calls } = fetchStub(200, { providers: [] });
    const result = await probeServer(fetch, 'http://x:8080');
    check(result.ok, 'probe ok on 200 {providers:[]}');
    check(calls[0]?.url === 'http://x:8080/auth/methods' && calls[0].method === 'GET',
      'probe GETs <server>/auth/methods');
  }
  {
    const { fetch } = fetchStub(200, { providers: ['google'] });
    const result = await probeServer(fetch, 'http://x:8080');
    check(result.ok, 'probe ok with advertised providers');
  }
  {
    const { fetch } = fetchStub(404, { message: 'nope' });
    const result = await probeServer(fetch, 'http://x:8080');
    check(!result.ok && typeof result.error === 'string', '404 → not ok with an error string');
  }
  {
    const { fetch } = fetchStub(200, 'html not json', { jsonThrows: true });
    const result = await probeServer(fetch, 'http://x:8080');
    check(!result.ok, 'non-JSON body → not ok (some other app answering)');
  }
  {
    const { fetch } = fetchStub(200, { notProviders: true });
    const result = await probeServer(fetch, 'http://x:8080');
    check(!result.ok, 'JSON without a providers array → not ok');
  }
  {
    const { fetch } = fetchStub(200, {}, { hangUntilAbort: true });
    const result = await probeServer(fetch, 'http://x:8080', 30);
    check(!result.ok, 'hanging server → not ok (timeout honored)');
  }

  console.log(failures === 0 ? 'PASS' : `FAIL (${failures})`);
  return failures;
}

main().then((code) => {
  process.exit(code === 0 ? 0 : 1);
});
