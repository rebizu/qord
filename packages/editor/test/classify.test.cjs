"use strict";

// src/export.ts
var QOV_END_MARKER = new Uint8Array([
  255,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0
]);

// src/classify.ts
var MEDIA_CHUNK_AUDIO = 16;
function isVideoType(type) {
  return type >= 1 && type <= 3;
}
function classifyMedia(chunkTypes) {
  let video = false;
  let audio = false;
  for (const type of chunkTypes) {
    if (isVideoType(type)) video = true;
    else if (type === MEDIA_CHUNK_AUDIO) audio = true;
  }
  if (video && audio) return "mixed";
  if (audio) return "audio";
  return "video";
}

// test/classify.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function main() {
  const KF = 1, PF = 2, BF = 3;
  const AU = MEDIA_CHUNK_AUDIO;
  const END = 255;
  check(classifyMedia([KF, PF, BF]) === "video", "video-only file classifies video");
  check(classifyMedia([AU, AU]) === "audio", "audio-only file classifies audio");
  check(classifyMedia([KF, AU, PF]) === "mixed", "both kinds present \u21D2 mixed");
  check(classifyMedia([AU, KF]) === "mixed", "mixed regardless of order");
  check(
    classifyMedia([KF, PF, BF, KF, KF, BF]) === "video",
    "many video chunks, no audio \u21D2 video (not mixed)"
  );
  check(classifyMedia([AU]) === "audio", "single audio chunk \u21D2 audio");
  check(classifyMedia([KF]) === "video", "single video chunk \u21D2 video");
  check(classifyMedia([KF, END]) === "video", "END chunk does not affect video classification");
  check(classifyMedia([AU, END]) === "audio", "END chunk does not affect audio classification");
  check(classifyMedia([END]) === "video", "END-only falls back to the video default");
  check(classifyMedia([32, 48]) === "video", "unknown types fall back to the video default");
  check(classifyMedia([32, KF, 48, AU]) === "mixed", "unknown types are ignored alongside real evidence");
  check(classifyMedia([]) === "video", "empty chunk list falls back to the video default");
  check(MEDIA_CHUNK_AUDIO === 16, "MEDIA_CHUNK_AUDIO is 0x10");
  console.log(failures === 0 ? "all classify tests passed" : `${failures} classify test(s) FAILED`);
  return failures;
}
process.exit(main());
