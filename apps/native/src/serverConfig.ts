/**
 * Server-URL config for the shell's first-run connect screen (native-ga
 * track). Framework-free — no Electron imports — so it runs under the node
 * test harness: normalizeServerUrl + probeServer are pure, FileConfigStore
 * takes an injected minimal-fs (main.ts passes the real node:fs).
 *
 * The probe targets GET /auth/methods: the one HTTP endpoint the SFU maps
 * unconditionally (OIDC track), returning {"providers":[...]} even when
 * auth providers are off — so a reachable qord server is distinguishable
 * from some other app answering on that port.
 */

export interface ShellServer {
  url: string;
  name?: string;
}

export interface ShellConfig {
  serverUrl: string;
  /** Remembered deployments (federation-client_20260928): the active
   * serverUrl is always among them. Absent in pre-federation files. */
  servers?: ShellServer[];
}

/** Minimal fs surface FileConfigStore needs (satisfied by node:fs). */
export interface JsonFs {
  existsSync(path: string): boolean;
  readFileSync(path: string): string | Buffer;
  writeFileSync(path: string, data: string): void;
}

/**
 * Normalize a user-typed server URL: trim, default the scheme to http://,
 * lowercase scheme+host, trim trailing slashes (subpaths survive for
 * reverse proxies). Returns null for anything that is not http(s) with a
 * host — the shell must never navigate to file:/javascript:/ftp: input.
 */
export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '') return null;
  return url.origin === `${url.protocol}//${url.host}` && url.pathname === '/'
    ? url.origin
    : url.origin + url.pathname.replace(/\/+$/, '');
}

/**
 * Probe that `serverUrl` is a qord server: GET /auth/methods must answer
 * 200 with JSON carrying a `providers` array. Returns { ok: true } or
 * { ok: false, error } with a user-displayable message. `timeoutMs` bounds
 * the wait (bad-internet positioning: fail fast, show the connect screen).
 */
export async function probeServer(
  fetchFn: typeof fetch,
  serverUrl: string,
  timeoutMs = 4000,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${serverUrl}/auth/methods`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, error: `server answered HTTP ${res.status} — is that a qord server?` };
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, error: 'that address answered, but not with qord JSON' };
    }
    if (
      typeof body !== 'object' ||
      body === null ||
      !Array.isArray((body as { providers?: unknown }).providers)
    ) {
      return { ok: false, error: 'that address answered, but not like a qord server' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'could not reach the server — check the address and try again' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * JSON config file under userData. Corrupt or wrong-shaped files read as
 * null (first-run state) instead of throwing — a broken config must never
 * brick the shell.
 */
export class FileConfigStore {
  constructor(private readonly fs: JsonFs, private readonly path: string) {}

  read(): ShellConfig | null {
    if (!this.fs.existsSync(this.path)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.fs.readFileSync(this.path).toString());
    } catch {
      return null;
    }
    const body = parsed as { serverUrl?: unknown; servers?: unknown } | null;
    const serverUrl = body?.serverUrl;
    if (typeof serverUrl !== 'string' || serverUrl === '') return null;
    const config: ShellConfig = { serverUrl };
    if (Array.isArray(body?.servers)) {
      const servers: ShellServer[] = [];
      for (const entry of body.servers) {
        if (typeof entry !== 'object' || entry === null) continue;
        const item = entry as { url?: unknown; name?: unknown };
        if (typeof item.url !== 'string' || item.url === '') continue;
        const server: ShellServer = { url: item.url };
        if (typeof item.name === 'string' && item.name !== '') server.name = item.name;
        servers.push(server);
      }
      config.servers = servers;
    }
    return config;
  }

  write(config: ShellConfig): string | null {
    try {
      this.fs.writeFileSync(this.path, JSON.stringify(config));
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
}

/** The display list for switcher parity (federation-client_20260928):
 * the active server first, then the remembered list in stored order.
 * Pre-federation single-entry files migrate to a one-server list, names
 * default to the host, entries that no longer normalize are dropped. */
export function listServers(config: ShellConfig | null): ShellServer[] {
  if (config === null) return [];
  const seen = new Set<string>();
  const list: ShellServer[] = [];
  const push = (url: string, name?: string): void => {
    const normalized = typeof url === 'string' ? normalizeServerUrl(url) : null;
    if (normalized === null || seen.has(normalized)) return;
    seen.add(normalized);
    list.push({ url: normalized, name: name !== undefined && name !== '' ? name : hostOf(normalized) });
  };
  push(config.serverUrl);
  if (Array.isArray(config.servers)) {
    for (const entry of config.servers) push(entry.url, entry.name);
  }
  return list;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A parsed join target: `https://<host>/join/<token>` names the server;
 * `qord://join/<token>` and bare invite tokens join whatever server the
 * shell is pointed at. Local grammar — the shell does not depend on
 * @qord/protocol (its main process loads compiled files directly). */
export function parseJoinTarget(raw: string): { url: string | null; token: string } | null {
  const text = raw.trim();
  if (/^(?:inv|tok)_[A-Za-z0-9_-]+$/.test(text)) return { url: null, token: text };
  const app = /^qord:\/\/join\/([A-Za-z0-9_-]+)$/.exec(text);
  if (app !== null) return { url: null, token: app[1] };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const path = /^\/join\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (path === null) return null;
  return { url: url.origin, token: path[1] };
}

export type JoinRoute =
  | { kind: 'join'; url: string | null; token: string }
  | { kind: 'server'; url: string }
  | { kind: 'none' };

/** What the shell should do with a pasted or handed-in string: a join
 * target, a plain server address (connect screen), or nothing. */
export function routeJoinInput(raw: string): JoinRoute {
  const target = parseJoinTarget(raw);
  if (target !== null) return { kind: 'join', url: target.url, token: target.token };
  const url = normalizeServerUrl(raw);
  if (url !== null) return { kind: 'server', url };
  return { kind: 'none' };
}

/** The protocol URL from a launch/second-instance argv, if any. */
export function joinUrlFromArgv(argv: string[]): string | null {
  for (const arg of argv) {
    if (arg.startsWith('qord://')) return arg;
  }
  return null;
}
