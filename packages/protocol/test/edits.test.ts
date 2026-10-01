// @qord/protocol edit-share tests (editor-share-mix_20261001 phase 2):
// share-link parsing and the framework-free edit-share HTTP helpers (mint /
// resolve with injected fetch). Membership is the gate server-side; the
// resolve payload carries room/name/edl and no identities.
import * as edits from '../src/index';
import type { ClipHttpOptions } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

interface RecordedCall {
  url: string;
  method: string;
  body: Uint8Array | null;
}

function fetchStub(status: number, payload: unknown): { fetch: typeof fetch; calls: RecordedCall[]; json: unknown } {
  const calls: RecordedCall[] = [];
  const json = payload;
  const stub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body instanceof Uint8Array ? init.body : null;
    calls.push({ url, method, body });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => json,
    };
  }) as unknown as typeof fetch;
  return { fetch: stub, calls, json };
}

const base: ClipHttpOptions = { baseUrl: 'http://x/', token: 'ses_abc' };

async function main(): Promise<number> {
  console.log('@qord/protocol edit-share tests');

  // --- parseEditShareLink: paths, absolute URLs, strict Crockford share.
  {
    const path = edits.parseEditShareLink('/e/ABCD2345');
    check(path !== null && path.share === 'ABCD2345' && path.origin === null,
      'parseEditShareLink reads a bare /e/ path');

    const url = edits.parseEditShareLink('https://qord.example:8080/e/ABCD2345?x=1#f');
    check(url !== null && url.share === 'ABCD2345' && url.origin === 'https://qord.example:8080',
      'parseEditShareLink reads an absolute URL with query/fragment');

    // Lowercase normalizes to the canonical uppercase share.
    const lower = edits.parseEditShareLink('/e/abcd2345');
    check(lower !== null && lower.share === 'ABCD2345', 'parseEditShareLink uppercases the share');

    // Rejects: wrong length, excluded glyphs (I/L/O/U), other routes, junk.
    check(edits.parseEditShareLink('/e/ABC') === null, 'parseEditShareLink rejects short shares');
    check(edits.parseEditShareLink('/e/ABCD23456789') === null, 'parseEditShareLink rejects long shares');
    check(edits.parseEditShareLink('/e/AIL OU23') === null, 'parseEditShareLink rejects non-Crockford glyphs');
    check(edits.parseEditShareLink('/c/ABCD2345') === null, 'parseEditShareLink rejects clip routes');
    check(edits.parseEditShareLink('/edit/3') === null, 'parseEditShareLink rejects editor routes');
    check(edits.parseEditShareLink('hello') === null, 'parseEditShareLink rejects junk');
  }

  // --- mintEditShare: idempotent POST returning the share id.
  {
    const { fetch, calls } = fetchStub(200, { share: 'ABCD2345' });
    const result = await edits.mintEditShare({ ...base, editId: 7, fetch });
    check(result.ok && result.share === 'ABCD2345', 'mintEditShare resolves the share id');
    check(calls[0].method === 'POST' && calls[0].url === 'http://x/edits/7/share?token=ses_abc',
      'mintEditShare posts to the share endpoint');
  }
  {
    const { fetch } = fetchStub(403, {});
    const result = await edits.mintEditShare({ ...base, editId: 7, fetch });
    check(!result.ok && result.status === 403, 'mintEditShare surfaces 403 as not-ok');
  }
  {
    const { fetch } = fetchStub(404, {});
    const result = await edits.mintEditShare({ ...base, editId: 999, fetch });
    check(!result.ok && result.status === 404, 'mintEditShare surfaces 404 as not-ok');
  }

  // --- resolveEditShare: member-gated room/name/edl payload.
  {
    const { fetch, calls } = fetchStub(200, { room: 'general', name: 'my edit', edl: '{"segments":[]}' });
    const result = await edits.resolveEditShare({ ...base, share: 'ABCD2345', fetch });
    check(result.ok && result.room === 'general' && result.name === 'my edit'
      && result.edl === '{"segments":[]}', 'resolveEditShare returns room/name/edl');
    check(calls[0].method === 'GET' && calls[0].url === 'http://x/edits/share/ABCD2345?token=ses_abc',
      'resolveEditShare hits the resolve endpoint');
  }
  {
    const { fetch } = fetchStub(404, {});
    const result = await edits.resolveEditShare({ ...base, share: 'ZZZZZZZZ', fetch });
    check(!result.ok && result.status === 404, 'resolveEditShare surfaces 404 as not-ok');
  }
  {
    const { fetch } = fetchStub(403, {});
    const result = await edits.resolveEditShare({ ...base, share: 'ABCD2345', fetch });
    check(!result.ok && result.status === 403, 'resolveEditShare surfaces 403 as not-ok');
  }

  // --- editShareUrl: what "copy link" puts on the board (clipShareUrl twin).
  check(edits.editShareUrl('http://x:8080/', 'ABCD2345') === 'http://x:8080/e/ABCD2345',
    'editShareUrl builds the /e/ link');
  check(edits.editShareUrl('http://x', 'ABCD2345') === 'http://x/e/ABCD2345',
    'editShareUrl tolerates a bare base');

  // --- network faults surface as status 0 (never throw).
  {
    const breaking = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    const mint = await edits.mintEditShare({ ...base, editId: 7, fetch: breaking });
    const resolve = await edits.resolveEditShare({ ...base, share: 'ABCD2345', fetch: breaking });
    check(!mint.ok && mint.status === 0, 'mintEditShare maps network faults to status 0');
    check(!resolve.ok && resolve.status === 0, 'resolveEditShare maps network faults to status 0');
  }

  console.log(failures === 0 ? 'EDIT SHARE TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
