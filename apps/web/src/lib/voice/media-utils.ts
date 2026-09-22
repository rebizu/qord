/**
 * Shared media-path helpers for the sender pipelines (camera + screen).
 * Framework-free: DOM-free except for the btoa/base64 conversion, which
 * runs in the browser only.
 */

/** Chunked so a large buffer can never blow the call stack in the spread. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export const VIDEO_MEDIA_TYPE = 0;

/** sid-framed binary envelope: [sid, mediaType, ...QOVP packet]. */
export function writeVideoEnvelope(sid: number, packet: Uint8Array): ArrayBuffer {
  const envelope = new Uint8Array(2 + packet.length);
  envelope[0] = sid;
  envelope[1] = VIDEO_MEDIA_TYPE;
  envelope.set(packet, 2);
  return envelope.buffer;
}
