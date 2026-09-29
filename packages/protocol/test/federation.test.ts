// @qord/protocol federation core (federation-client_20260928 phase 2):
// join-link parsing (https / qord:// / bare token), manifest discovery,
// the per-origin server-list store, legacy-session migration, and the
// reserved HOME line parse. Framework-free — storage and fetch are
// injected, so node scripts everything.
import {
  ServerList,
  fetchManifest,
  migrateLegacySession,
  parseJoinLink,
  parseManifest,
  parseServerLine,
  scopedStore,
  type AuthStore,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** In-memory AuthStore stand-in. */
function memoryStore(): AuthStore {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
  };
}

async function main(): Promise<number> {
  console.log('parseJoinLink:');
  const https = parseJoinLink('https://hub.example/join/inv_abc123');
  check(https !== null && https.origin === 'https://hub.example' && https.token === 'inv_abc123',
    'https join URL → origin + token');
  const ported = parseJoinLink('http://localhost:8080/join/tok_legacy9');
  check(ported !== null && ported.origin === 'http://localhost:8080' && ported.token === 'tok_legacy9',
    'http URL with port keeps the origin verbatim');
  const bare = parseJoinLink('inv_abc123');
  check(bare !== null && bare.origin === null && bare.token === 'inv_abc123',
    'bare invite token → null origin (active server)');
  const scheme = parseJoinLink('qord://join/inv_abc123');
  check(scheme !== null && scheme.origin === null && scheme.token === 'inv_abc123',
    'qord:// join URL → null origin (shell resolves the target)');
  check(parseJoinLink('  inv_trimmed  ')?.token === 'inv_trimmed', 'pasted whitespace is trimmed');
  check(parseJoinLink('https://hub.example/other/inv_x') === null, 'wrong path is not a join link');
  check(parseJoinLink('https://hub.example/join/') === null, 'empty token is not a join link');
  check(parseJoinLink('hello world') === null, 'plain text is not a join link');
  check(parseJoinLink('') === null, 'empty input is not a join link');
  check(parseJoinLink('ftp://hub.example/join/inv_x') === null, 'non-http(s) web scheme refused');

  console.log('manifest:');
  const full = parseManifest({ server: 'qord', name: 'My Hub', description: 'desc', icon: 'i.png' });
  check(full !== null && full.name === 'My Hub' && full.description === 'desc' && full.icon === 'i.png',
    'full manifest parses with all fields');
  const minimal = parseManifest({ server: 'qord', name: 'plain' });
  check(minimal !== null && minimal.name === 'plain' && minimal.description === undefined
    && minimal.icon === undefined, 'minimal manifest parses; optional fields absent');
  check(parseManifest({ server: 'notqord', name: 'x' }) === null, 'foreign server field refused');
  check(parseManifest({ server: 'qord' }) === null, 'manifest without a name refused');
  check(parseManifest('garbage') === null, 'non-object payload refused');
  check(parseManifest(null) === null, 'null payload refused');

  /** Minimal fetch stub: records the URL, answers with a canned status+body. */
  function manifestStub(status: number, body: string): { fetch: typeof fetch; urls: string[] } {
    const urls: string[] = [];
    const stub = (url: string) => {
      urls.push(url);
      return Promise.resolve({
        ok: status < 400,
        status,
        json: () => {
          if (body === 'not json') return Promise.reject(new SyntaxError('bad json'));
          return Promise.resolve(JSON.parse(body));
        },
      });
    };
    return { fetch: stub as unknown as typeof fetch, urls };
  }

  const { fetch: okFetch, urls } = manifestStub(200, '{"server":"qord","name":"Net Hub"}');
  const fetched = await fetchManifest(okFetch, 'https://hub.example/');
  check(fetched !== null && fetched.name === 'Net Hub', 'manifest fetch parses a 200 body');
  check(urls[0] === 'https://hub.example/.well-known/qord.json', 'fetch hits the well-known path');
  check(await fetchManifest(manifestStub(404, '{}').fetch, 'https://hub.example') === null,
    '404 degrades to null');
  check(await fetchManifest(manifestStub(200, 'not json').fetch, 'https://hub.example') === null,
    'invalid JSON degrades to null');

  console.log('server list store:');
  const store = memoryStore();
  const list = new ServerList(store);
  check(list.list().length === 0, 'fresh store lists nothing');
  list.upsert({ origin: 'https://a.example', name: 'A' });
  list.upsert({ origin: 'https://b.example', name: 'B', icon: 'b.png' });
  check(list.list().map((s) => s.origin).join(',') === 'https://a.example,https://b.example',
    'upserts append in order');
  list.upsert({ origin: 'https://a.example', name: 'A2' });
  check(list.list().length === 2 && list.get('https://a.example')?.name === 'A2',
    'same-origin upsert replaces, never duplicates');
  list.setSession('https://a.example', 'ses_a');
  check(list.get('https://a.example')?.session === 'ses_a', 'session stores under its origin');
  check(list.get('https://b.example')?.session === null, 'session-less entry reads null');
  check(list.getSession('https://nope.example') === null, 'unknown origin session is null');
  list.setSession('https://b.example', 'ses_b');
  list.upsert({ origin: 'https://b.example', name: 'B2' });
  check(list.get('https://b.example')?.session === 'ses_b',
    'upsert without a session preserves the stored one');
  list.remove('https://a.example');
  check(list.get('https://a.example') === null && list.list().length === 1, 'remove drops the entry');
  list.remove('https://ghost.example');
  check(list.list().length === 1, 'removing an unknown origin is a no-op');
  check(list.activeOrigin() === null, 'no active origin initially');
  list.setActiveOrigin('https://b.example');
  check(list.activeOrigin() === 'https://b.example', 'active origin persists');
  const reloaded = new ServerList(store);
  check(reloaded.list().length === 1 && reloaded.activeOrigin() === 'https://b.example',
    'state survives a reload over the same store');
  store.set('qord.servers', '{corrupt');
  check(new ServerList(store).list().length === 0, 'corrupt store degrades to empty, never throws');

  console.log('origin migration:');
  const legacy = memoryStore();
  check(migrateLegacySession(legacy, 'https://a.example') === false, 'absent legacy key is a no-op');
  legacy.set('qord.session', 'ses_old');
  legacy.set('qord.name', 'rene');
  check(migrateLegacySession(legacy, 'https://a.example') === true, 'present legacy key migrates');
  const a = scopedStore(legacy, 'https://a.example');
  check(a.get('qord.session') === 'ses_old' && a.get('qord.name') === 'rene',
    'session + name moved under the issuing origin');
  check(legacy.get('qord.session') === null && legacy.get('qord.name') === null,
    'legacy keys are removed (lossless move)');
  check(migrateLegacySession(legacy, 'https://a.example') === false, 'migration is idempotent');
  const both = memoryStore();
  both.set('qord.session', 'ses_stale');
  both.set('qord.https://b.example.session', 'ses_new');
  check(migrateLegacySession(both, 'https://b.example') === true && both.get('qord.https://b.example.session') === 'ses_new',
    'a already-scoped session wins over the stale legacy copy');
  check(scopedStore(both, 'https://c.example').get('qord.session') === null,
    'other origins see nothing of b\u0027s session');

  console.log('HOME line parse (reserved):');
  const home = parseServerLine('HOME room=general node=https://node1.example.com');
  check(home.kind === 'home' && home.room === 'general' && home.node === 'https://node1.example.com',
    'HOME parses room + node');
  const homeWs = parseServerLine('HOME room=vc node=ws://node1:9000/ws');
  check(homeWs.kind === 'home' && homeWs.node === 'ws://node1:9000/ws', 'ws-scheme node parses verbatim');
  const homeShort = parseServerLine('HOME');
  check(homeShort.kind === 'home' && homeShort.room === '' && homeShort.node === '',
    'missing args parse to empty strings, never throw');

  console.log(failures === 0 ? 'FEDERATION TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code === 0 ? 0 : 1));
