/**
 * Client-side auth flow (users-invites_20260922): claim an invite into an
 * account, persist the session token, clear it on logout. Framework-free —
 * the browser wiring (localStorage, WebSocket) is injected, so node tests
 * script the exchange and the store.
 */

import { parseServerLine, Verbs } from './line';
import type { UserRole } from './line';
import type { SfuConnection } from './connection';

export class AuthError extends Error {}

/** Key/value persistence for the session token (localStorage in the app). */
export interface AuthStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Browser localStorage adapter; guarded so importing this module in node
 * (tests) never touches DOM globals. */
export const browserStore: AuthStore = {
  get(key) {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  },
  set(key, value) {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  },
  remove(key) {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  },
};

/** Storage keys under one namespace so logout can be precise. */
export const SessionKeys = {
  session: 'qord.session',
  name: 'qord.name',
} as const;

/** One-line control socket — just enough for the pre-JOIN CLAIM exchange. */
export interface ControlSocket {
  send(line: string): void;
  onLine(handler: (line: string) => void): void;
  onError(handler: (err: Error) => void): void;
  close(): void;
}

export type SocketFactory = (url: string) => Promise<ControlSocket>;

/** Browser WebSocket adapter implementing ControlSocket. */
export const webSocketFactory: SocketFactory = (url) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () =>
      resolve({
        send: (line) => ws.send(line + '\n'),
        onLine: (handler) => {
          ws.onmessage = (ev) => {
            if (typeof ev.data !== 'string') return;
            for (const line of ev.data.split('\n')) {
              if (line.length > 0) handler(line);
            }
          };
        },
        onError: (handler) => {
          ws.onerror = () => handler(new Error('WebSocket connection failed'));
        },
        close: () => ws.close(),
      });
    ws.onerror = () => reject(new Error('WebSocket connection failed'));
  });

export interface Identity {
  user: number;
  name: string;
  discrim: string;
  role: UserRole;
  session: string;
}

export class AuthFlow {
  constructor(
    private readonly store: AuthStore,
    private readonly factory: SocketFactory,
    private readonly wsUrl: string,
  ) {}

  /** The stored session token, or null when this device never claimed one. */
  storedSession(): string | null {
    return this.store.get(SessionKeys.session);
  }

  /** Stored display name from the last claim (used as the JOIN default). */
  storedName(): string | null {
    return this.store.get(SessionKeys.name);
  }

  /** Claims an invite (or the bootstrap token) into an account, persists the
   * session, and resolves the identity. Server ERRs — e.g. a taken
   * discriminator — reject with AuthError and persist nothing, so the invite
   * stays burnable for a corrected retry. */
  async claim(invite: string, name: string, room: string, discrim?: string, timeoutMs = 5000): Promise<Identity> {
    const socket = await this.factory(this.wsUrl);
    try {
      const identity = await new Promise<Identity>((resolve, reject) => {
        const timer = setTimeout(() => reject(new AuthError('timed out waiting for CLAIMED')), timeoutMs);
        socket.onLine((line) => {
          const ev = parseServerLine(line);
          if (ev.kind === 'claimed') {
            clearTimeout(timer);
            resolve({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role, session: ev.session });
          } else if (ev.kind === 'err') {
            clearTimeout(timer);
            reject(new AuthError(ev.reason));
          }
        });
        socket.send(Verbs.claim(invite, name, room, discrim));
      });

      this.store.set(SessionKeys.session, identity.session);
      this.store.set(SessionKeys.name, identity.name);
      return identity;
    } finally {
      socket.close();
    }
  }

  /** Clears the stored session (current device only; the account survives). */
  logout(): void {
    this.store.remove(SessionKeys.session);
    this.store.remove(SessionKeys.name);
  }

  /** Revokes a session server-side, then clears the local copy. Token
   * possession authorizes the revocation; resolves to false when the server
   * rejected it (e.g. already dead) — the local logout happens regardless. */
  async logoutEverywhere(session?: string): Promise<boolean> {
    const token = session ?? this.store.get(SessionKeys.session);
    let revoked = false;
    if (token) {
      try {
        const socket = await this.factory(this.wsUrl);
        try {
          revoked = await new Promise<boolean>((resolve, reject) => {
            const timer = setTimeout(() => reject(new AuthError('timed out')), 5000);
            socket.onLine((line) => {
              const ev = parseServerLine(line);
              if (ev.kind === 'ok') {
                clearTimeout(timer);
                resolve(true);
              } else if (ev.kind === 'err') {
                clearTimeout(timer);
                reject(new AuthError(ev.reason));
              }
            });
            socket.send(Verbs.sessionRevoke(token));
          });
        } finally {
          socket.close();
        }
      } catch {
        // best effort: the local logout proceeds even if the round-trip fails
      }
    }
    this.logout();
    return revoked;
  }
}

/** The authenticated-account shape carried by IDENT/CLAIMED lines. */
export interface ResolvedIdentity {
  user: number;
  name: string;
  discrim: string;
  role: UserRole;
}

/** Resolves the first IDENT event on a connection (attach the subscription
 * BEFORE calling connect(), the line arrives mid-handshake), or null when no
 * identity arrives within the timeout — anonymous legacy sessions never
 * send one. */
export function awaitIdent(connection: SfuConnection, timeoutMs = 5000): Promise<ResolvedIdentity | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(null);
    }, timeoutMs);
    const off = connection.events.add((ev) => {
      if (ev.kind !== 'ident') return;
      clearTimeout(timer);
      off();
      resolve({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role });
    });
  });
}
