/**
 * App-side server runtime (federation-client_20260928): the web client is a
 * user agent holding N servers — one live connection at a time, every piece
 * of per-server state scoped under its issuing origin. Thin glue over the
 * framework-free @qord/protocol federation core; the browser specifics
 * (location, localStorage) live here.
 */

import {
  ServerList,
  browserStore,
  migrateLegacySession,
  scopedStore,
  type AuthStore,
} from '@qord/protocol';

/** Boots the multi-server runtime: one-time legacy migration (pre-
 * federation `qord.session` moves under its issuing origin), then the
 * active origin — the stored switcher choice, else the serving origin. */
export function bootServers(store: AuthStore = browserStore): {
  servers: ServerList;
  origin: string;
  scoped: AuthStore;
} {
  migrateLegacySession(store, location.origin);
  const servers = new ServerList(store);
  const origin = servers.activeOrigin() ?? location.origin;
  return { servers, origin, scoped: scopedStore(store, origin) };
}

/** The ws endpoint for a server origin: same scheme upgrade as the old
 * location-based helper, generalized to any origin. */
export function wsUrlFor(origin: string): string {
  const url = new URL(origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  return url.toString();
}
