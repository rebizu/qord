/**
 * Upload share links (chat-uploads_20261005): the client-side grammar for
 * /u/<share>/<name> pointers in chat text — the parseClipLinks precedent
 * (whitespace tokens, punctuation-stripped, strict path), but the name
 * rides along: image extensions drive inline rendering, and the serve URL
 * is returned ready to use. Framework-free; node tests pin the grammar.
 */

/** The share-id grammar the server mints: 8-char Crockford base32 (no
 * I/L/O/U). One place so scanner and server can't drift. */
const UPLOAD_ID_CLASS = '[0-9A-HJKMNP-TV-Z]';
const UPLOAD_PATH = new RegExp(`^/u/(${UPLOAD_ID_CLASS}{8})/(.+)$`);

export interface UploadLinkRef {
  shareId: string;
  /** The stored filename as embedded in the link (decoded). */
  name: string;
  /** Ready-to-fetch serve URL: same-origin path or the full absolute URL. */
  url: string;
}

/**
 * Scans chat text for upload links: `/u/<share>/<name>` paths and absolute
 * URLs whose path matches. Distinct share ids in occurrence order;
 * duplicates collapse. Links wrapped in punctuation or quotes still parse.
 */
export function parseUploadLinks(text: string): UploadLinkRef[] {
  const refs: UploadLinkRef[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[("'<[]+/, '').replace(/[)"'>,.;:!?\]]+$/, '');
    let origin = '';
    let path: string | null = null;
    if (/^https?:\/\//i.test(token)) {
      try {
        const parsed = new URL(token);
        origin = parsed.origin;
        path = parsed.pathname;
      } catch {
        path = null;
      }
    } else if (token.startsWith('/')) {
      path = token;
    }
    if (path === null) continue;
    const match = UPLOAD_PATH.exec(path);
    if (!match || seen.has(match[1])) continue;
    seen.add(match[1]);
    const name = decodeURIComponent(match[2]);
    refs.push({
      shareId: match[1],
      name,
      // The link segment is ALREADY escaped by the poster — never re-encode.
      url: `${origin}/u/${match[1]}/${match[2]}`,
    });
  }
  return refs;
}

/** Inline-renderable image extensions (client-side sniff by name — the
 * server stores content types verbatim but links carry the name). */
export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
}
