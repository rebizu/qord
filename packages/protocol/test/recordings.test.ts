// @qord/protocol recordings tests (m4-vod-selfhost_20260922 phase 4): the
// framework-free pieces behind the replay UI — an HTTP-range StreamDataSource
// for QovStreamingDecoder, a recordings-list collector for the count + row
// line pair, and the keyframe-aligned clip byte-range math. Node harness,
// fetch injected.
import {
  HttpRangeDataSource,
  RecordingListCollector, SessionListCollector,
  clipByteRange,
  type ClipChunk,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

/** Minimal fetch stub: scripted Range GETs + one HEAD with content-length. */
function fetchStub(totalSize: number, data: Uint8Array): { fetch: typeof fetch; ranges: string[] } {
  const ranges: string[] = [];
  const stub = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range');
    if (range === null) {
      // HEAD: expose the total size
      return { ok: true, status: 200, headers: new Headers({ 'content-length': String(totalSize) }) };
    }
    ranges.push(range);
    const match = /bytes=(\d+)-(\d+)/.exec(range)!;
    const from = Number(match[1]);
    const to = Number(match[2]);
    return {
      ok: true,
      status: 206,
      headers: new Headers(),
      arrayBuffer: async () => data.slice(from, to + 1).buffer,
    };
  }) as unknown as typeof fetch;
  return { fetch: stub, ranges };
}

async function main(): Promise<number> {
  console.log('@qord/protocol recordings tests');

  // --- HttpRangeDataSource: HEAD sizing + Range reads.
  {
    const data = new Uint8Array(58);
    for (let i = 0; i < data.length; i++) data[i] = i;
    const { fetch, ranges } = fetchStub(data.length, data);
    const source = new HttpRangeDataSource({ url: 'http://x/recordings/1.qov?token=ses_a', fetch });

    check(await source.init(), 'init succeeds against a sized file');
    check(source.getSize() === 58, 'size comes from the HEAD content-length');
    check(source.isComplete() === true, 'a sized source is complete (finite, not live)');
    check(source.isAvailable(0, 58) && !source.isAvailable(0, 59), 'isAvailable bounds to the size');

    const slice = await source.read(10, 5);
    check(slice.length === 5 && slice[0] === 10 && slice[4] === 14, 'read returns the requested byte slice');
    check(ranges.length === 1 && ranges[0] === 'bytes=10-14', 'read issues exactly one Range GET');
  }
  {
    const failing = (async () => ({ ok: false, status: 404, headers: new Headers() })) as unknown as typeof fetch;
    const source = new HttpRangeDataSource({ url: 'http://x/missing.qov', fetch: failing });
    check(!(await source.init()), 'init fails cleanly on a bad URL');
    check(source.getSize() === null, 'failed init leaves the size unknown');
  }
  {
    // Some servers/proxies reject HEAD (405): init must fall back to a
    // bytes=0-0 GET and read the total from Content-Range.
    const seen: string[] = [];
    const noHead = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get('range');
      if (init?.method === 'HEAD' || range === null) {
        return { ok: false, status: 405, headers: new Headers() };
      }
      seen.push(range!);
      return {
        ok: true,
        status: 206,
        headers: new Headers({ 'content-range': 'bytes 0-0/90601' }),
        arrayBuffer: async () => new Uint8Array([1]).buffer,
      };
    }) as unknown as typeof fetch;
    const source = new HttpRangeDataSource({ url: 'http://x/recordings/1.qov', fetch: noHead });
    check(await source.init(), 'init falls back to a ranged GET when HEAD is rejected');
    check(source.getSize() === 90601, 'size comes from the Content-Range total');
    check(seen[0] === 'bytes=0-0', 'the probe is a single bytes=0-0 GET');
  }

  // --- RecordingListCollector: RECORDINGS count=N followed by N rows.
  {
    const collector = new RecordingListCollector();
    collector.push({ kind: 'recordings', count: 2 } as never);
    check(!collector.done(), 'not done before the rows arrive');
    collector.push({
      kind: 'recordingRow', rec: 2, room: 'general', publisher: 'rene#1234',
      startedMs: 100, endedMs: 200, sizeBytes: 58, state: 'completed',
    } as never);
    collector.push({
      kind: 'recordingRow', rec: 1, room: 'general', publisher: 'opa#0001',
      startedMs: 50, endedMs: 90, sizeBytes: 34, state: 'completed',
    } as never);
    check(collector.done() && collector.rows().length === 2, 'collector completes after count rows');
    check(collector.rows()[0]!.rec === 2, 'rows keep wire order');
    check(collector.rows()[0]!.sess === 0, 'rows default to standalone (sess 0)');
  }

  // --- SessionListCollector (recording-mixing_20260924): SESSIONS count=N
  // followed by N session rows, same fold.
  {
    const collector = new SessionListCollector();
    collector.push({ kind: 'sessions', count: 2 } as never);
    check(!collector.done(), 'session collector not done before the rows arrive');
    collector.push({
      kind: 'sessionRow', sess: 9, room: 'general',
      startedMs: 100, endedMs: 0, recordings: 2, state: 'recording',
    } as never);
    collector.push({
      kind: 'sessionRow', sess: 4, room: 'general',
      startedMs: 50, endedMs: 90, recordings: 1, state: 'completed',
    } as never);
    check(collector.done() && collector.rows().length === 2, 'session collector completes after count rows');
    check(collector.rows()[0]!.sess === 9 && collector.rows()[0]!.state === 'recording',
      'session rows keep wire order and state');
    check(collector.rows()[1]!.recordings === 1, 'session rows carry the track count');
  }
  {
    const collector = new RecordingListCollector();
    collector.push({
      kind: 'recordingRow', rec: 5, room: 'g', publisher: 'x#1',
      startedMs: 1, endedMs: 2, sizeBytes: 3, state: 'recording',
    } as never);
    check(collector.rows().length === 1, 'rows before the count are still kept');
  }

  // --- clipByteRange: keyframe-aligned start, inclusive end chunk.
  {
    // File: header 24B, then KF@0us(13B), P@60ms(11B), P@120ms(11B), END.
    const chunks: ClipChunk[] = [
      { offset: 24, size: 13, timestamp: 0, type: 1 },
      { offset: 37, size: 11, timestamp: 60_000, type: 2 },
      { offset: 48, size: 11, timestamp: 120_000, type: 2 },
      { offset: 59, size: 10, timestamp: 0, type: 255 },
    ];

    const clip = clipByteRange(chunks, 30_000, 130_000);
    check(clip !== null && clip.from === 24 && clip.to === 59 && clip.headerSize === 24,
      'clip starts at the keyframe at/before start, includes the end chunk, carries the header size');

    const exactKeyframe = clipByteRange(chunks, 60_000, 60_000);
    check(exactKeyframe !== null && exactKeyframe.from === 24,
      'a start inside a P-frame range rewinds to the previous keyframe');

    check(clipByteRange(chunks, 500_000, 600_000) === null,
      'a range before any frame content yields no clip');

    const tail = clipByteRange(chunks, 60_000, 10_000_000);
    check(tail !== null && tail.from === 24 && tail.to === 59,
      'an end past the stream clamps to the last media chunk (END excluded)');
  }

  console.log(failures === 0 ? 'recordings tests: all green' : `recordings tests: ${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
