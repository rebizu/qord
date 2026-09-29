/**
 * Federation client core (federation-client_20260928): the client is a user
 * agent holding N servers, not the app of one server. Framework-free —
 * fetch and storage are injected, so node tests script everything. The one
 * invariant here: a token for origin X is only ever sent to X; every helper
 * keys state by the origin that issued it.
 */

import { SessionKeys, type AuthStore } from './auth';

/** One parsed join link: `https://<host>/join/<token>`, `qord://join/<token>`
 * or a bare invite token. `origin` is null when the link does not name a
 * server (bare token, qord:// scheme) — the caller targets the active
 * server or lets the native shell resolve it. */
export interface JoinLink {
  origin: string | null;
  token: string;
}

const BARE_TOKEN = /^(?:inv|tok)_[A-Za-z0-9_-]+$/;
const APP_JOIN = /^qord:\/\/join\/([A-Za-z0-9_-]+)$/;
const WEB_JOIN_PATH = /^\/join\/([A-Za-z0-9_-]+)$/;

/** Parses a pasted or clicked join link. Returns null for anything that is
 * not unambiguously a join link — the caller never guesses an origin. */
export function parseJoinLink(input: string): JoinLink | null {
  const text = input.trim();
  if (BARE_TOKEN.test(text)) return { origin: null, token: text };
  if (APP_JOIN.test(text)) return { origin: null, token: APP_JOIN.exec(text)![1] };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const path = WEB_JOIN_PATH.exec(url.pathname);
  if (path === null) return null;
  return { origin: url.origin, token: path[1] };
}

/** The public server identity advertised at /.well-known/qord.json. */
export interface ServerManifest {
  name: string;
  description?: string;
  icon?: string;
}

/** Validates a manifest payload. Anything unexpected (old server, garbage,
 * a non-qord `server` field) is null so callers can show "not a qord
 * server" instead of rendering nonsense. */
export function parseManifest(payload: unknown): ServerManifest | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const body = payload as Record<string, unknown>;
  if (body.server !== 'qord' || typeof body.name !== 'string' || body.name.length === 0) return null;
  const manifest: ServerManifest = { name: body.name };
  if (typeof body.description === 'string' && body.description.length > 0)
    manifest.description = body.description;
  if (typeof body.icon === 'string' && body.icon.length > 0) manifest.icon = body.icon;
  return manifest;
}

/** Fetches `{baseUrl}/.well-known/qord.json`. A failed request (404, bad
 * JSON, network error) is null — the manifest never becomes a hard
 * dependency, mirroring fetchAuthMethods. */
export async function fetchManifest(fetchFn: typeof fetch, baseUrl: string): Promise<ServerManifest | null> {
  try {
    const response = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/.well-known/qord.json`);
    if (!response.ok) return null;
    return parseManifest(await response.json());
  } catch {
    return null;
  }
}

/** One remembered deployment: identity from its manifest, session issued by
 * it. The session NEVER leaves this origin. */
export interface ServerEntry {
  origin: string;
  name: string;
  icon?: string;
  session: string | null;
}

const SERVERS_KEY = 'qord.servers';
const ACTIVE_ORIGIN_KEY = 'qord.activeOrigin';

/** The server list over a key/value store (localStorage in the app).
 * Uniqueness is per origin — an upsert replaces the entry, and a session
 * once stored survives name/icon refreshes unless explicitly cleared. */
export class ServerList {
  constructor(private readonly store: AuthStore) {}

  list(): ServerEntry[] {
    const raw = this.store.get(SERVERS_KEY);
    if (raw === null) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const entries: ServerEntry[] = [];
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue;
      const { origin, name, icon, session } = item as Record<string, unknown>;
      if (typeof origin !== 'string' || typeof name !== 'string') continue;
      const entry: ServerEntry = { origin, name, session: typeof session === 'string' ? session : null };
      if (typeof icon === 'string' && icon.length > 0) entry.icon = icon;
      entries.push(entry);
    }
    return entries;
  }

  get(origin: string): ServerEntry | null {
    return this.list().find((entry) => entry.origin === origin) ?? null;
  }

  /** Inserts or replaces by origin. `session: undefined` keeps the stored
   * session; an explicit null clears it. */
  upsert(entry: { origin: string; name: string; icon?: string; session?: string | null }): void {
    const previous = this.get(entry.origin);
    const servers = this.list().filter((existing) => existing.origin !== entry.origin);
    const merged: ServerEntry = {
      origin: entry.origin,
      name: entry.name,
      session: entry.session !== undefined ? entry.session : previous?.session ?? null,
    };
    if (entry.icon !== undefined) merged.icon = entry.icon;
    else if (previous?.icon !== undefined) merged.icon = previous.icon;
    servers.push(merged);
    this.save(servers);
  }

  remove(origin: string): void {
    this.save(this.list().filter((entry) => entry.origin !== origin));
  }

  /** Stores a session under its issuing origin (the scoping invariant). */
  setSession(origin: string, session: string | null): void {
    const servers = this.list();
    const entry = servers.find((candidate) => candidate.origin === origin);
    if (!entry) return;
    entry.session = session;
    this.save(servers);
  }

  getSession(origin: string): string | null {
    return this.get(origin)?.session ?? null;
  }

  /** The deployment this client is currently connected to (v1 shows one
   * live connection at a time). */
  activeOrigin(): string | null {
    return this.store.get(ACTIVE_ORIGIN_KEY);
  }

  setActiveOrigin(origin: string | null): void {
    if (origin === null) this.store.remove(ACTIVE_ORIGIN_KEY);
    else this.store.set(ACTIVE_ORIGIN_KEY, origin);
  }

  private save(servers: ServerEntry[]): void {
    this.store.set(SERVERS_KEY, JSON.stringify(servers));
  }
}

/** Namespaces an AuthStore under one origin: `qord.x` reads and writes
 * `qord.<origin>.x`. This is the seam every per-origin client state goes
 * through, so two servers never see each other's sessions or rooms. */
export function scopedStore(store: AuthStore, origin: string): AuthStore {
  return {
    get: (key) => store.get(scopeKey(origin, key)),
    set: (key, value) => store.set(scopeKey(origin, key), value),
    remove: (key) => store.remove(scopeKey(origin, key)),
  };
}

function scopeKey(origin: string, key: string): string {
  return key.startsWith('qord.') ? `qord.${origin}.${key.slice('qord.'.length)}` : key;
}

/** One-time migration for pre-federation profiles: the legacy
 * `qord.session`/`qord.name` pair moves under its issuing origin (web:
 * location.origin; native: the saved server URL). Absent legacy keys are a
 * no-op; when a scoped session already exists it wins and the stale legacy
 * copy is dropped. Returns whether anything was migrated. */
export function migrateLegacySession(store: AuthStore, origin: string): boolean {
  const legacySession = store.get(SessionKeys.session);
  if (legacySession === null) return false;
  const scoped = scopedStore(store, origin);
  if (scoped.get(SessionKeys.session) === null) {
    scoped.set(SessionKeys.session, legacySession);
    const legacyName = store.get(SessionKeys.name);
    if (legacyName !== null) scoped.set(SessionKeys.name, legacyName);
  }
  store.remove(SessionKeys.session);
  store.remove(SessionKeys.name);
  return true;
}
