/**
 * OIDC popup handoff + foreign-join decision (federation-client_20260928
 * phase 3). A foreign qord page opens the target server's /auth/oidc/login
 * in a popup, carrying its own origin; the callback lands on complete.html
 * in popup mode, which requires an explicit consent click and postMessages
 * the session to the EXACT opener origin — never `*`, never auto-stored.
 * The home side accepts only well-formed handoffs from the exact origin it
 * is waiting on. Framework-free: message events are structural
 * {origin, data} stand-ins so node tests everything.
 */

import type { AuthMethod } from './oidc';

/** The one message kind a complete.html popup is allowed to post. */
export const POPUP_SESSION_KIND = 'qord-session-handoff';

/** The payload shape crossing the popup boundary. */
export interface PopupSessionMessage {
  kind: typeof POPUP_SESSION_KIND;
  session: string;
}

/** Builds the handoff payload; null for anything that is not a `ses_`
 * token — invite tokens never ride the popup path. */
export function popupSessionMessage(session: string): PopupSessionMessage | null {
  return session.startsWith('ses_') ? { kind: POPUP_SESSION_KIND, session } : null;
}

/** The popup-side consent gate: the payload exists only after an explicit
 * user click, and only for the exact opener origin the server bound into
 * the handshake. The page posts `message` with `targetOrigin` verbatim. */
export class PopupConsent {
  private granted = false;

  grant(): void {
    this.granted = true;
  }

  handoff(session: string, targetOrigin: string): { message: PopupSessionMessage; targetOrigin: string } | null {
    if (!this.granted) return null;
    const message = popupSessionMessage(session);
    if (message === null) return null;
    return { message, targetOrigin };
  }
}

/** The home-side validator: returns the session only when the message
 * arrived from the exact origin this page is waiting on AND carries the
 * well-formed handoff payload. Anything else — wrong origin, port
 * differences, foreign kinds, non-ses_ tokens — is null. */
export function acceptPopupMessage(
  message: { origin: string; data: unknown },
  expectedOrigin: string,
): string | null {
  if (message.origin !== expectedOrigin) return null;
  if (typeof message.data !== 'object' || message.data === null) return null;
  const body = message.data as Record<string, unknown>;
  if (body.kind !== POPUP_SESSION_KIND) return null;
  if (typeof body.session !== 'string' || !body.session.startsWith('ses_')) return null;
  return body.session;
}

/** What the foreign-join dialog renders, from the parsed join link × the
 * target's advertised sign-in methods × the active identity. */
export interface JoinDecision {
  /** False → the invite targets another server; the dialog shows that
   * server's identity and both join paths. */
  sameOrigin: boolean;
  /** Display name prefilled from the active identity (editable). */
  prefillName: string | null;
  /** The advertised provider to offer as the popup path, if any. */
  oidc: AuthMethod | null;
}

/** Decides how a join link joins: bare tokens and same-origin links stay in
 * the normal login flow (token prefilled); foreign origins get the dialog
 * with a prefilled CLAIM and — when the target advertises providers — the
 * OIDC popup path alongside it. */
export function decideJoin(input: {
  inviteOrigin: string | null;
  currentOrigin: string;
  methods: AuthMethod[];
  displayName: string | null;
}): JoinDecision {
  const sameOrigin = input.inviteOrigin === null || input.inviteOrigin === input.currentOrigin;
  return {
    sameOrigin,
    prefillName: input.displayName,
    oidc: input.methods[0] ?? null,
  };
}
