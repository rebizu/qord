// @qord/editor unit tests — esbuild+node, check() harness (editor
// precedent). Covers the mixed-aware media classifier (mixed-recordings
// phase 1): a recording's lane kind derives from the chunk types present in
// its index — `mixed` requires evidence of BOTH media.
import { classifyMedia, MEDIA_CHUNK_AUDIO } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  const KF = 0x01, PF = 0x02, BF = 0x03; // video chunk types
  const AU = MEDIA_CHUNK_AUDIO; // 0x10
  const END = 0xff;

  check(classifyMedia([KF, PF, BF]) === 'video', 'video-only file classifies video');
  check(classifyMedia([AU, AU]) === 'audio', 'audio-only file classifies audio');
  check(classifyMedia([KF, AU, PF]) === 'mixed', 'both kinds present ⇒ mixed');
  check(classifyMedia([AU, KF]) === 'mixed', 'mixed regardless of order');
  check(classifyMedia([KF, PF, BF, KF, KF, BF]) === 'video',
    'many video chunks, no audio ⇒ video (not mixed)');
  check(classifyMedia([AU]) === 'audio', 'single audio chunk ⇒ audio');
  check(classifyMedia([KF]) === 'video', 'single video chunk ⇒ video');

  // END (0xFF) and unknown types are neither media — they don't fabricate
  // evidence.
  check(classifyMedia([KF, END]) === 'video', 'END chunk does not affect video classification');
  check(classifyMedia([AU, END]) === 'audio', 'END chunk does not affect audio classification');
  check(classifyMedia([END]) === 'video', 'END-only falls back to the video default');
  check(classifyMedia([0x20, 0x30]) === 'video', 'unknown types fall back to the video default');
  check(classifyMedia([0x20, KF, 0x30, AU]) === 'mixed', 'unknown types are ignored alongside real evidence');

  // Empty index: unchanged default (video) — the caller's header check
  // (audioChannels) still refines audio-only files upstream.
  check(classifyMedia([]) === 'video', 'empty chunk list falls back to the video default');

  // The audio constant stays pinned — sources.ts and the recorder both
  // treat 0x10 as the audio/above boundary.
  check(MEDIA_CHUNK_AUDIO === 0x10, 'MEDIA_CHUNK_AUDIO is 0x10');

  console.log(failures === 0 ? 'all classify tests passed' : `${failures} classify test(s) FAILED`);
  return failures;
}

process.exit(main());
