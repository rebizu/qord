// @qord/protocol OIDC auth-method tests (oidc-signup_20260922 phase 3): the
// framework-free auth-methods module — discovery of enabled providers from
// /auth/methods and capture of the callback session token. Node harness, no
// DOM; fetch and storage are injected like AuthFlow's store/socket.
import {
  captureCallbackSession,
  fetchAuthMethods,
  parseAuthMethods,
  SessionKeys,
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

function memoryStore(): AuthStore & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

/** Minimal fetch stub: records the URL, replays a canned payload. */
function fetchStub(payload: unknown, ok = true): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = [];
  const stub = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return {
      ok,
      status: ok ? 200 : 404,
      json: async () => payload,
    };
  }) as unknown as typeof fetch;
  return { fetch: stub, urls };
}

async function main(): Promise<number> {
  console.log('@qord/protocol oidc auth-method tests');

  // --- parseAuthMethods: the /auth/methods contract, tolerant of "off".
  {
    const off = parseAuthMethods({ providers: [] });
    check(off.providers.length === 0, 'empty provider list parses to []');
    check(parseAuthMethods({}).providers.length === 0, 'missing providers field parses to []');
    check(parseAuthMethods(null).providers.length === 0, 'null payload parses to []');
    check(parseAuthMethods('nonsense').providers.length === 0, 'garbage payload parses to []');

    const on = parseAuthMethods({
      providers: [{ id: 'oidc', label: 'Google', url: '/auth/oidc/login' }],
    });
    check(on.providers.length === 1, 'advertised provider is listed');
    check(on.providers[0]!.id === 'oidc' && on.providers[0]!.label === 'Google'
      && on.providers[0]!.url === '/auth/oidc/login',
      'provider id/label/url round-trip');
    check(parseAuthMethods({ providers: [{ nope: true }, 'x'] }).providers.length === 0,
      'malformed provider entries are skipped');
  }

  // --- parseAuthMethods hasOwner: the fresh-install signal
  // (fresh-install-setup_20261001). Only an explicit false opens the setup
  // card; anything else (old server, garbage) is a normal running install.
  {
    const fresh = parseAuthMethods({ providers: [], hasOwner: false });
    check(fresh.hasOwner === false, 'fresh-install payload surfaces hasOwner false');
    check(fresh.providers.length === 0, 'fresh-install payload keeps the providers array');

    const claimed = parseAuthMethods({
      providers: [{ id: 'oidc', label: 'Google', url: '/auth/oidc/login' }],
      hasOwner: true,
    });
    check(claimed.hasOwner === true, 'claimed payload surfaces hasOwner true');
    check(claimed.providers.length === 1 && claimed.providers[0]!.label === 'Google',
      'hasOwner true keeps advertised providers');

    check(parseAuthMethods({ providers: [] }).hasOwner === true,
      'legacy payload without the field defaults hasOwner true');
    check(parseAuthMethods({}).hasOwner === true, 'missing providers still defaults hasOwner true');
    check(parseAuthMethods(null).hasOwner === true, 'null payload defaults hasOwner true');
    check(parseAuthMethods({ providers: [], hasOwner: 'garbage' }).hasOwner === true,
      'non-boolean hasOwner defaults true (only explicit false is a fresh install)');
  }

  // --- fetchAuthMethods: hits /auth/methods relative to the server base.
  {
    const { fetch, urls } = fetchStub({
      providers: [{ id: 'oidc', label: 'Google', url: '/auth/oidc/login' }],
    });
    const methods = await fetchAuthMethods(fetch, 'http://127.0.0.1:8080');
    check(urls[0] === 'http://127.0.0.1:8080/auth/methods', 'fetch hits /auth/methods on the base URL');
    check(methods.providers.length === 1 && methods.providers[0]!.label === 'Google',
      'fetch returns advertised providers');
  }
  {
    const { fetch } = fetchStub('ignored', false);
    const methods = await fetchAuthMethods(fetch, 'http://127.0.0.1:8080');
    check(methods.providers.length === 0, 'failed discovery falls back to no providers');
    check(methods.hasOwner === true, 'failed discovery falls back to a normal install');
  }
  {
    const { fetch } = fetchStub({ providers: [], hasOwner: false });
    const methods = await fetchAuthMethods(fetch, 'http://127.0.0.1:8080');
    check(methods.providers.length === 0 && methods.hasOwner === false,
      'fetch surfaces the fresh-install signal end to end');
  }

  // --- captureCallbackSession: complete.html#session=ses_... → stored.
  {
    const store = memoryStore();
    const token = captureCallbackSession('#session=ses_abc123', store);
    check(token === 'ses_abc123', 'session token captured from the callback fragment');
    check(store.dump()[SessionKeys.session] === 'ses_abc123', 'captured session persisted');
  }
  {
    const store = memoryStore();
    check(captureCallbackSession('', store) === null, 'missing fragment captures nothing');
    check(captureCallbackSession('#session=garbage', store) === null, 'non-ses_ token rejected');
    check(captureCallbackSession('#other=1', store) === null, 'unrelated fragment captures nothing');
    check(Object.keys(store.dump()).length === 0, 'rejected fragments store nothing');
  }
  {
    // A captured OIDC session must be indistinguishable from a claimed one:
    // the auto-resume path reads the same key.
    const store = memoryStore();
    const token = captureCallbackSession('#session=ses_live', store);
    check(store.get(SessionKeys.session) === token, 'captured session uses the shared session key');
  }

  console.log(failures === 0 ? 'auth-method tests: all green' : `auth-method tests: ${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
