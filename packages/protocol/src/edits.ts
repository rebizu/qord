/**
 * Edit-share HTTP helpers (editor-share-mix_20261001). Framework-free —
 * fetch is injected, so node tests script the HTTP surface (clips.ts
 * precedent). The share link replays the EDIT: membership is the gate, and
 * the /e/<share> page fetches sources with the viewer's own session.
 *
 *  - mintEditShare: POST /edits/{id}/share (owner or account admin) —
 *    idempotent, the same share comes back on every mint.
 *  - resolveEditShare: GET /edits/share/{share} (member of the edit's
 *    room) — { room, name, edl }, no identities in the payload.
 *  - parseEditShareLink / editShareUrl: the /e/<share> grammar, strict
 *    Crockford after uppercasing (clip-share twin).
 */

/** Options shared with the clips helpers: base URL + session token; fetch
 * is injected (tests) and bound at the call boundary — a bare native-fetch
 * reference stored on a class field throws "Illegal invocation" in
 * browsers. */
import type { ClipHttpOptions } from './clips';
export type { ClipHttpOptions };

export type EditShareResult = { ok: true; share: string } | { ok: false; status: number };
export type EditShareResolve =
  | { ok: true; room: string; name: string; edl: string }
  | { ok: false; status: number };

/** The share grammar: 8-char Crockford base32 after uppercasing — no
 * I/L/O/U, so a link survives transcription. Non-shares (other routes,
 * wrong length, excluded glyphs) parse as null. */
export function parseEditShareLink(input: string): { share: string; origin: string | null } | null {
  const text = input.trim();
  if (!text)
    return null;
  let origin: string | null = null;
  let path = text;
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      origin = url.origin;
      path = url.pathname;
    } catch {
      return null;
    }
  }
  const match = /^\/e\/([0-9A-Za-z]{8})$/.exec(path);
  if (!match)
    return null;
  const share = match[1].toUpperCase();
  if (!/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/.test(share))
    return null;
  return { share, origin };
}

/** Mints (idempotently) an edit's public share id; 403 = not the owner or
 * an account admin, 404 = unknown edit. */
export async function mintEditShare(
  options: ClipHttpOptions & { editId: number },
): Promise<EditShareResult> {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  try {
    const response = await fetchFn(
      `${baseUrl}/edits/${options.editId}/share?token=${options.token}`,
      { method: 'POST' });
    if (!response.ok)
      return { ok: false, status: response.status };
    const payload = (await response.json()) as Record<string, unknown>;
    return { ok: true, share: String(payload['share'] ?? '') };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Resolves a share to the replay payload — membership is the gate
 * server-side; 403 = not a member of the edit's room, 404 = unknown or
 * deleted edit. */
export async function resolveEditShare(
  options: ClipHttpOptions & { share: string },
): Promise<EditShareResolve> {
  const fetchFn = options.fetch ?? ((...args) => fetch(...args));
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  try {
    const response = await fetchFn(
      `${baseUrl}/edits/share/${options.share}?token=${options.token}`);
    if (!response.ok)
      return { ok: false, status: response.status };
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      ok: true,
      room: String(payload['room'] ?? ''),
      name: String(payload['name'] ?? ''),
      edl: String(payload['edl'] ?? ''),
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** The public share URL for an edit (what "copy link" puts on the board). */
export function editShareUrl(baseUrl: string, shareId: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/e/${shareId}`;
}
