/**
 * Binary media envelope — the TS mirror of server/Qord.Sfu/Protocol/MediaEnvelope.
 * [u8 sid][u8 mediaType][QOVP packet untouched]; the QOVP header is the
 * 20-byte big-endian v2 header from qov-streaming-spec §3. The client builds
 * and reads envelopes; the SFU copies payloads without opening them.
 */

export const QOVP_HEADER_SIZE = 20;
export const QOVP_VERSION = 0x02;

export interface QovpHeader {
  packetType: number;
  version: number;
  seq: number;
  frameId: number;
  fragmentId: number;
  fragmentCount: number;
  payloadSize: number;
}

export function parseQovpHeader(source: Uint8Array, offset = 0): QovpHeader | null {
  if (source.length < offset + QOVP_HEADER_SIZE) return null;
  if (
    source[offset] !== 0x51 /* Q */ ||
    source[offset + 1] !== 0x4f /* O */ ||
    source[offset + 2] !== 0x56 /* V */ ||
    source[offset + 3] !== 0x50 /* P */
  ) {
    return null;
  }
  const version = source[offset + 4]!;
  if (version !== QOVP_VERSION) return null;
  const view = new DataView(source.buffer, source.byteOffset + offset, QOVP_HEADER_SIZE);
  return {
    packetType: source[offset + 5]!,
    version,
    seq: view.getUint32(6, false),
    frameId: view.getUint32(10, false),
    fragmentId: view.getUint16(14, false),
    fragmentCount: view.getUint16(16, false),
    payloadSize: view.getUint16(18, false),
  };
}

export function writeQovpHeader(header: QovpHeader): Uint8Array {
  const out = new Uint8Array(QOVP_HEADER_SIZE);
  out[0] = 0x51;
  out[1] = 0x4f;
  out[2] = 0x56;
  out[3] = 0x50;
  out[4] = header.version;
  out[5] = header.packetType;
  const view = new DataView(out.buffer);
  view.setUint32(6, header.seq, false);
  view.setUint32(10, header.frameId, false);
  view.setUint16(14, header.fragmentId, false);
  view.setUint16(16, header.fragmentCount, false);
  view.setUint16(18, header.payloadSize, false);
  return out;
}

export const ENVELOPE_PREFIX_BYTES = 2;

export interface EnvelopeRead {
  sid: number;
  mediaType: number;
  header: QovpHeader;
  /** Untouched payload — the QOVP packet body. */
  payload: Uint8Array;
}

export function writeMediaEnvelope(
  sid: number,
  mediaType: number,
  qovpPacket: Uint8Array,
): Uint8Array {
  if (qovpPacket.length < QOVP_HEADER_SIZE)
    throw new Error('QOVP packet shorter than its header');
  const out = new Uint8Array(ENVELOPE_PREFIX_BYTES + qovpPacket.length);
  out[0] = sid;
  out[1] = mediaType;
  out.set(qovpPacket, ENVELOPE_PREFIX_BYTES);
  return out;
}

export function readMediaEnvelope(source: Uint8Array): EnvelopeRead | null {
  if (source.length < ENVELOPE_PREFIX_BYTES + QOVP_HEADER_SIZE) return null;
  const header = parseQovpHeader(source, ENVELOPE_PREFIX_BYTES);
  if (!header) return null;
  if (source.length < ENVELOPE_PREFIX_BYTES + QOVP_HEADER_SIZE + header.payloadSize) return null;
  return {
    sid: source[0]!,
    mediaType: source[1]!,
    header,
    payload: source.slice(ENVELOPE_PREFIX_BYTES + QOVP_HEADER_SIZE),
  };
}
