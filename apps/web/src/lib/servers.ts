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
  SessionKeys,
  type AuthStore,
} from '@qord/protocol';

/** The origin the app is currently pointed at — kept in sync by the App
 * shell (boot + every switch) so any component can read the RIGHT scoped
 * state without threading the origin through props. */
let currentOrigin = typeof location === 'undefined' ? '' : location.origin;

export function setActiveOrigin(origin: string): void {
  currentOrigin = origin;
}

/** The active origin for origin-relative HTTP calls (uploads, manifests). */
export function activeOrigin(): string {
  return currentOrigin;
}

/** The active origin's session token — THE way app code reads the session
 * (the legacy `qord.session` key is migrated away and no longer written;
 * every direct read of it is a federation bug). */
export function activeSessionToken(): string | null {
  if (currentOrigin === '') return null;
  return scopedStore(browserStore, currentOrigin).get(SessionKeys.session);
}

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
