/**
 * Auth-methods discovery + OIDC callback capture (oidc-signup_20260922).
 * Framework-free — fetch and storage are injected, so node tests script both.
 * The server advertises providers on /auth/methods (empty when OIDC is off),
 * the callback lands on /auth/oidc/complete.html#session=ses_… and this
 * module moves that token into the shared session store, making an
 * OIDC-signed-in browser indistinguishable from an invite-claimed one.
 */

import { SessionKeys, type AuthStore } from './auth';

/** One advertised sign-in provider (e.g. id "oidc", label "Google"). */
export interface AuthMethod {
  id: string;
  label: string;
  url: string;
}

/** The parsed /auth/methods payload: the advertised providers plus the
 * fresh-install signal (fresh-install-setup_20261001) — `hasOwner: false`
 * means the bootstrap token is still claimable and the login screen offers
 * its owner-claim card. Legacy payloads without the field default to true:
 * an old server always renders the classic login. */
export interface AuthMethods {
  providers: AuthMethod[];
  hasOwner: boolean;
}

/** A fresh degenerate result per call — a shared mutable constant would let
 * one caller's mutation of `providers` leak into every other result. */
const noMethods = (): AuthMethods => ({ providers: [], hasOwner: true });

/** Parses the /auth/methods payload. Tolerant by design: anything unexpected
 * (OIDC off, old server, garbage) degrades to "no providers" so the login
 * screen renders exactly the invite form it always did. Only an explicit
 * `hasOwner: false` is a fresh install — absent or non-boolean stays true. */
export function parseAuthMethods(payload: unknown): AuthMethods {
  if (typeof payload !== 'object' || payload === null) return noMethods();
  const providers = (payload as { providers?: unknown }).providers;
  if (!Array.isArray(providers)) return noMethods();
  const methods: AuthMethod[] = [];
  for (const entry of providers) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { id, label, url } = entry as Record<string, unknown>;
    if (typeof id === 'string' && id.length > 0 && typeof label === 'string' && label.length > 0
      && typeof url === 'string' && url.length > 0) {
      methods.push({ id, label, url });
    }
  }
  const hasOwner = (payload as { hasOwner?: unknown }).hasOwner;
  return { providers: methods, hasOwner: hasOwner !== false };
}

/** Fetches the advertised providers from `{baseUrl}/auth/methods`. A failed
 * request is "no providers, normal install" — the button never becomes a
 * hard dependency. */
export async function fetchAuthMethods(fetchFn: typeof fetch, baseUrl: string): Promise<AuthMethods> {
  try {
    const response = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/auth/methods`);
    if (!response.ok) return noMethods();
    return parseAuthMethods(await response.json());
  } catch {
    return noMethods();
  }
}

/** Consumes the callback redirect fragment (`#session=ses_…`): persists the
 * token under the shared session key and returns it. Anything else — absent
 * fragment, a non-`ses_` token, an unrelated hash — stores nothing and
 * returns null so the page can show a failure instead of a broken session. */
export function captureCallbackSession(fragment: string, store: AuthStore): string | null {
  const token = /^#session=(.+)$/.exec(fragment)?.[1] ?? null;
  if (token === null || !token.startsWith('ses_')) return null;
  store.set(SessionKeys.session, token);
  return token;
}
