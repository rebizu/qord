/**
 * Media-kind classification (mixed-recordings_20260925 phase 1): a
 * recording's lane kind derives from the chunk types present in its index.
 * Framework-free and byte-blind — callers pass the index's chunk `type`
 * bytes; nothing here touches media payloads.
 *
 * Precedent rule (editor-polish lane classifier): the header alone lies —
 * video publishers declare audio channels in their header even for
 * video-only streams. Chunk-type evidence is the truth, and `mixed`
 * requires evidence of BOTH media (audio-only or video-only stays as-is).
 */

/** QOV chunk type byte for audio (video frames live below it: 0x01–0x03;
 * 0xFF is the END marker, neither media). Mirrors QOV_CHUNK_AUDIO. */
export const MEDIA_CHUNK_AUDIO = 0x10;

export type MediaKind = 'video' | 'audio' | 'mixed';

function isVideoType(type: number): boolean {
  return type >= 0x01 && type <= 0x03;
}

/** Classifies a file from the chunk types in its decoded index:
 * both a video frame type and AUDIO present ⇒ `mixed`; only audio ⇒
 * `audio`; otherwise `video` (the historic default — unknown types and an
 * empty list fabricate no evidence; the caller's header audioChannels
 * check refines audio-only files upstream). */
export function classifyMedia(chunkTypes: number[]): MediaKind {
  let video = false;
  let audio = false;
  for (const type of chunkTypes) {
    if (isVideoType(type)) video = true;
    else if (type === MEDIA_CHUNK_AUDIO) audio = true;
  }
  if (video && audio) return 'mixed';
  if (audio) return 'audio';
  return 'video';
}
