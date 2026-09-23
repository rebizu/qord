// @qord/protocol clips tests (vod-completion_20260923 phase 2): the `clip`
// server event parse and the framework-free clips HTTP helpers (upload /
// list / delete with injected fetch). Node harness.
import { parseServerLine, type ClipHttpOptions } from '../src/index';
import * as clips from '../src/index';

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
  console.log('@qord/protocol clips tests');

  // --- CLIP event parsing (dual contract with SfuLines.Clip).
  const minted = parseServerLine('CLIP clip=4 rec=1 state=minted');
  check(minted.kind === 'clip' && (minted as any).clip === 4 && (minted as any).rec === 1
    && (minted as any).state === 'minted', 'CLIP minted parses');
  const deleted = parseServerLine('CLIP clip=4 rec=1 state=deleted');
  check(deleted.kind === 'clip' && (deleted as any).state === 'deleted', 'CLIP deleted parses');

  // --- listClips: member-gated GET returning typed rows.
  {
    const { fetch, calls } = fetchStub(200, [
      { id: 7, uploader: 'rene#1234', shareId: 'ABCD2345', sizeBytes: 58, durationMs: 3400, createdMs: 169 },
    ]);
    const result = await clips.listClips({ ...base, recordingId: 3, fetch });
    check(result.ok && result.clips.length === 1, 'listClips returns the rows');
    check(result.ok && result.clips[0].uploader === 'rene#1234' && result.clips[0].shareId === 'ABCD2345',
      'listClips rows carry uploader + share id');
    check(calls[0].url === 'http://x/recordings/3/clips?token=ses_abc' && calls[0].method === 'GET',
      'listClips hits the member listing endpoint');
  }
  {
    const { fetch } = fetchStub(403, {});
    const result = await clips.listClips({ ...base, recordingId: 3, fetch });
    check(!result.ok && result.status === 403, 'listClips surfaces 403 as not-ok');
  }

  // --- uploadClip: opaque bytes as the body, duration in the query.
  {
    const { fetch, calls } = fetchStub(201, { id: 9, shareId: 'QWERT123' });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const result = await clips.uploadClip({ ...base, recordingId: 3, bytes, durationMs: 3400, fetch });
    check(result.ok && result.shareId === 'QWERT123' && result.id === 9, 'uploadClip resolves id + share id');
    check(calls[0].method === 'POST'
      && calls[0].url === 'http://x/recordings/3/clips?token=ses_abc&duration_ms=3400',
      'uploadClip posts to the recording endpoint with duration_ms');
    check(calls[0].body !== null && calls[0].body!.length === 4, 'uploadClip sends the raw bytes as the body');
  }
  {
    const { fetch } = fetchStub(413, {});
    const result = await clips.uploadClip({ ...base, recordingId: 3, bytes: new Uint8Array(8), durationMs: 1, fetch });
    check(!result.ok && result.status === 413, 'uploadClip surfaces 413 as not-ok');
  }

  // --- deleteClip.
  {
    const { fetch, calls } = fetchStub(200, {});
    const result = await clips.deleteClip({ ...base, clipId: 9, fetch });
    check(result.ok, 'deleteClip resolves on 200');
    check(calls[0].method === 'DELETE' && calls[0].url === 'http://x/clips/9?token=ses_abc',
      'deleteClip hits the clip endpoint with DELETE');
  }
  {
    const { fetch } = fetchStub(403, {});
    const result = await clips.deleteClip({ ...base, clipId: 9, fetch });
    check(!result.ok && result.status === 403, 'deleteClip surfaces 403 as not-ok');
  }

  console.log(failures === 0 ? 'CLIPS TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
