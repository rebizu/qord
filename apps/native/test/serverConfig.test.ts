// @qord/native serverConfig tests (native-ga_20260923 phase 1): pure
// server-URL config logic for the first-run connect screen — normalization,
// file-store round-trip, and the /auth/methods probe contract. Node harness
// (no Electron), matching the @qord/protocol test style.
import {
  normalizeServerUrl,
  probeServer,
  FileConfigStore,
  joinUrlFromArgv,
  listServers,
  parseJoinTarget,
  routeJoinInput,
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

  // --- federation (federation-client_20260928 phase 4): server list,
  // join-target parsing, argv routing.

  console.log('server list config:');
  {
    const legacy = listServers({ serverUrl: 'http://a:8080' });
    check(legacy.length === 1 && legacy[0].url === 'http://a:8080' && legacy[0].name === 'a:8080',
      'legacy single-entry config migrates to a one-server list (host as name)');
    const listed = listServers({
      serverUrl: 'http://b:8080',
      servers: [
        { url: 'http://a:8080', name: 'A hub' },
        { url: 'http://b:8080' },
      ],
    });
    check(listed.length === 2 && listed[0].url === 'http://b:8080' && listed[0].name === 'b:8080'
      && listed[1].name === 'A hub',
      'stored list survives; names default to host when absent');
    const missing = listServers({ serverUrl: 'http://active:8080', servers: [{ url: 'http://other:8080' }] });
    check(missing.length === 2 && missing[0].url === 'http://active:8080',
      'active server missing from the list is prepended');
    const broken = listServers({
      serverUrl: 'http://ok:8080',
      servers: [
        { url: 'not a url' },
        { url: '' },
        { name: 'no url' } as unknown as { url: string; name?: string },
        { url: 'http://fine:1' },
      ],
    });
    check(broken.length === 2 && broken.every((s) => s.url.startsWith('http://')),
      'unnormalizable entries are dropped, never thrown');
    check(listServers(null).length === 0, 'no config lists nothing');
  }
  {
    const fs = memFs();
    const store = new FileConfigStore(fs, CFG);
    store.write({
      serverUrl: 'http://a:8080',
      servers: [{ url: 'http://a:8080' }, { url: 'http://b:8080', name: 'B' }],
    });
    const readBack = store.read();
    check(readBack?.servers?.length === 2 && readBack.servers[1].name === 'B',
      'server list round-trips through the config file');
    const bad = new FileConfigStore(memFs({ [CFG]: '{"serverUrl":"http://a","servers":"nope"}' }), CFG);
    check(bad.read()?.servers === undefined, 'non-array servers field degrades to legacy shape');
  }

  console.log('join target parsing:');
  {
    const web = parseJoinTarget('https://hub.example/join/inv_abc');
    check(web !== null && web.url === 'https://hub.example' && web.token === 'inv_abc',
      'web join URL → origin + token');
    const ported = parseJoinTarget('http://localhost:8080/join/tok_x');
    check(ported?.url === 'http://localhost:8080' && ported.token === 'tok_x', 'port kept verbatim');
    const scheme = parseJoinTarget('qord://join/inv_abc');
    check(scheme !== null && scheme.url === null && scheme.token === 'inv_abc',
      'qord:// join → token only (shell resolves the server)');
    const bare = parseJoinTarget('  inv_pasted  ');
    check(bare?.url === null && bare.token === 'inv_pasted', 'bare invite token → token only');
    check(parseJoinTarget('https://hub.example/other/inv_x') === null, 'wrong path refused');
    check(parseJoinTarget('hello world') === null, 'plain text refused');
    check(parseJoinTarget('') === null, 'empty refused');
  }

  console.log('join routing:');
  {
    const link = routeJoinInput('https://hub.example/join/inv_abc');
    check(link.kind === 'join' && link.url === 'https://hub.example', 'join URL routes to join with a server');
    const bare = routeJoinInput('qord://join/inv_abc');
    check(bare.kind === 'join' && bare.url === null, 'qord:// routes to join on the current server');
    const server = routeJoinInput('myserver:8080');
    check(server.kind === 'server' && server.url === 'http://myserver:8080',
      'plain address routes to the connect screen');
    check(routeJoinInput('???').kind === 'none', 'garbage routes nowhere');
  }

  console.log('argv routing:');
  {
    check(joinUrlFromArgv(['/usr/bin/qord', 'qord://join/inv_x']) === 'qord://join/inv_x',
      'protocol URL found in argv');
    check(joinUrlFromArgv(['--flag']) === null, 'plain argv yields nothing');
    check(joinUrlFromArgv([]) === null, 'empty argv yields nothing');
  }

  console.log(failures === 0 ? 'PASS' : `FAIL (${failures})`);
  return failures;
}

main().then((code) => {
  process.exit(code === 0 ? 0 : 1);
});
