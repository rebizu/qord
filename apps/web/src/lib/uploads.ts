/**
 * Upload glue (chat-uploads_20261005): POST a File to the ACTIVE ORIGIN's
 * member-gated endpoint and return the /u/{share}/{name} link — which the
 * caller posts as a normal chat message (zero WS change: the link IS the
 * share). The session travels as a query param, from the caller — which
 * reads it through the ACTIVE ORIGIN's scoped store (federation rule).
 */

export async function uploadAttachment(
  origin: string,
  room: string,
  file: File,
  session: string,
): Promise<string> {
  const url = `${origin}/rooms/${encodeURIComponent(room)}/uploads` +
    `?token=${encodeURIComponent(session)}` +
    `&filename=${encodeURIComponent(file.name)}` +
    `&content_type=${encodeURIComponent(file.type || 'application/octet-stream')}`;
  const response = await fetch(url, { method: 'POST', body: file });
  if (!response.ok) {
    throw new Error(`upload failed: ${response.status}`);
  }
  const body = (await response.json()) as { path: string };
  return body.path;
}
