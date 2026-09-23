/**
 * Clips HTTP helpers (vod-completion_20260923). Framework-free — fetch is
 * injected, so node tests script the HTTP surface. The `clip` wire event
 * itself is parsed in line.ts; these helpers drive the HTTP side of the
 * clip lifecycle for the recordings panel:
 *
 *  - listClips: the member-gated listing for one recording.
 *  - uploadClip: POSTs the browser-cut clip bytes (header + media + END)
 *    as an opaque body; duration_ms is self-reported because the server
 *    never opens the blob (envelope-only).
 *  - deleteClip: uploader or admin; kills the public share link.
 *
 * The `CLIP clip= rec= state=minted|deleted` broadcast arrives over the WS
 * so open panels can refresh; these helpers cover everything else.
 */

/** One clip row from the member listing. */
export interface ClipView {
  id: number;
  uploader: string | null;
  shareId: string;
  sizeBytes: number;
  durationMs: number;
  createdMs: number;
}

export type ClipListResult = { ok: true; clips: ClipView[] } | { ok: false; status: number };
export type ClipUploadResult = { ok: true; id: number; shareId: string } | { ok: false; status: number };
export type ClipDeleteResult = { ok: true } | { ok: false; status: number };

/** Shared options: base URL + session token; fetch is injected (tests) and
 * bound at the call boundary — a bare native-fetch reference stored on a
 * class field throws "Illegal invocation" in browsers. */
export interface ClipHttpOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}

function boundFetch(options: ClipHttpOptions): typeof fetch {
  return options.fetch ?? ((...args) => fetch(...args));
}

function base(options: ClipHttpOptions): string {
  return stripSlash(options.baseUrl);
}

function stripSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Lists a recording's clips (member-gated server-side). */
export async function listClips(
  options: ClipHttpOptions & { recordingId: number },
): Promise<ClipListResult> {
  const fetchFn = boundFetch(options);
  try {
    const response = await fetchFn(
      `${base(options)}/recordings/${options.recordingId}/clips?token=${options.token}`);
    if (!response.ok)
      return { ok: false, status: response.status };
    const rows = (await response.json()) as Array<Record<string, unknown>>;
    return {
      ok: true,
      clips: rows.map((row) => ({
        id: Number(row['id'] ?? 0),
        uploader: typeof row['uploader'] === 'string' ? (row['uploader'] as string) : null,
        shareId: String(row['shareId'] ?? ''),
        sizeBytes: Number(row['sizeBytes'] ?? 0),
        durationMs: Number(row['durationMs'] ?? 0),
        createdMs: Number(row['createdMs'] ?? 0),
      })),
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Uploads the clip bytes (opaque body) for a recording; resolves the new
 * clip id + share id. 413 means Clip:MaxBytes was exceeded. */
export async function uploadClip(
  options: ClipHttpOptions & { recordingId: number; bytes: Uint8Array; durationMs: number },
): Promise<ClipUploadResult> {
  const fetchFn = boundFetch(options);
  try {
    const response = await fetchFn(
      `${base(options)}/recordings/${options.recordingId}/clips?token=${options.token}&duration_ms=${options.durationMs}`,
      // Runtime fetch accepts a Uint8Array body on every target (undici,
      // browsers); BodyInit's type just predates that overload.
      { method: 'POST', body: options.bytes as unknown as BodyInit });
    if (!response.ok)
      return { ok: false, status: response.status };
    const payload = (await response.json()) as Record<string, unknown>;
    return {
      ok: true,
      id: Number(payload['id'] ?? 0),
      shareId: String(payload['shareId'] ?? ''),
    };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Deletes a clip (uploader or admin server-side); the share link dies. */
export async function deleteClip(
  options: ClipHttpOptions & { clipId: number },
): Promise<ClipDeleteResult> {
  const fetchFn = boundFetch(options);
  try {
    const response = await fetchFn(
      `${base(options)}/clips/${options.clipId}?token=${options.token}`,
      { method: 'DELETE' });
    return response.ok ? { ok: true } : { ok: false, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** The public share URL for a clip (what "copy link" puts on the board). */
export function clipShareUrl(baseUrl: string, shareId: string): string {
  return `${stripSlash(baseUrl)}/c/${shareId}`;
}
