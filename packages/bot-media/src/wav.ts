/**
 * Native streaming WAV reader (bot-file-playback_20260925): parses the RIFF
 * header, then yields 16 kHz mono frames through the PcmSource contract.
 *
 * Phase 1 covers PCM 16-bit (mono/stereo downmix) at 16 kHz; phase 2 adds
 * the other bit depths, EXTENSIBLE headers, and the linear resampler.
 * Chunk-based file layout means data is pulled from the ByteWindow on
 * demand — multi-hour files never load fully into memory.
 */

import { PcmSource, PCM_SOURCE_RATE, FRAME_SAMPLES } from './pcmsource';
import { ByteWindow } from './window';

const TAG = (bytes: Uint8Array, off: number): string =>
  String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!);

interface WavFormat {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** Absolute byte offset of the data chunk payload in the window. */
  dataStart: number;
  /** Payload byte length as declared (may exceed the real window size). */
  dataBytes: number;
}

function parseHeader(win: ByteWindow): WavFormat {
  const head = win.read(0, Math.min(12, win.size));
  if (head.length < 12 || TAG(head, 0) !== 'RIFF' || TAG(head, 8) !== 'WAVE') {
    throw new Error('not a WAV file (RIFF/WAVE magic missing)');
  }
  let off = 12;
  let fmt: Omit<WavFormat, 'dataStart' | 'dataBytes'> | null = null;
  let dataStart = -1;
  let dataBytes = -1;
  while (off + 8 <= win.size) {
    const idBytes = win.read(off, off + 8);
    const id = TAG(idBytes, 0);
    const chunkSize = new DataView(idBytes.buffer, idBytes.byteOffset + 4, 4).getUint32(0, true);
    const body = off + 8;
    if (id === 'fmt ') {
      const fmtBytes = win.read(body, Math.min(body + Math.min(chunkSize, 40), win.size));
      if (fmtBytes.length < 16) throw new Error('WAV fmt chunk truncated');
      const dv = new DataView(fmtBytes.buffer, fmtBytes.byteOffset, fmtBytes.byteLength);
      fmt = {
        audioFormat: dv.getUint16(0, true),
        channels: dv.getUint16(2, true),
        sampleRate: dv.getUint32(4, true),
        bitsPerSample: dv.getUint16(14, true),
      };
    } else if (id === 'data') {
      dataStart = body;
      dataBytes = chunkSize;
    }
    off = body + chunkSize + (chunkSize % 2); // chunks are word-aligned
  }
  if (fmt === null) throw new Error('WAV fmt chunk missing');
  if (dataStart < 0) throw new Error('WAV data chunk missing');
  return { ...fmt, dataStart, dataBytes };
}

export class WavPcmSource implements PcmSource {
  private readonly fmt: WavFormat;
  private readonly bytesPerFrame: number;
  /** Byte offset of the next unread sample inside the window. */
  private nextByte: number;
  /** Downmixed mono samples waiting to fill a frame (crosses reads). */
  private carry: number[] = [];
  private closed = false;

  constructor(private readonly win: ByteWindow) {
    this.fmt = parseHeader(win);
    if (this.fmt.audioFormat !== 1) {
      throw new Error(`unsupported WAV encoding ${this.fmt.audioFormat} (phase 1 reads PCM 16-bit; EXTENSIBLE/float land in phase 2)`);
    }
    if (this.fmt.bitsPerSample !== 16) {
      throw new Error(`unsupported WAV bit depth ${this.fmt.bitsPerSample} (phase 1 reads PCM 16-bit)`);
    }
    if (this.fmt.channels < 1 || this.fmt.channels > 8) {
      throw new Error(`unsupported WAV channel count ${this.fmt.channels}`);
    }
    this.bytesPerFrame = (this.fmt.bitsPerSample / 8) * this.fmt.channels;
    if (this.fmt.sampleRate !== PCM_SOURCE_RATE) {
      // Phase 2: LinearResampler — until then, be loud instead of wrong.
      throw new Error(`resampling ${this.fmt.sampleRate} Hz to 16 kHz lands in phase 2; use a 16 kHz file for now`);
    }
    this.nextByte = this.fmt.dataStart;
  }

  /** Mono sample count after downmix (one sample per interleaved frame). */
  get frames(): number {
    const sampleFrames = Math.floor(this.fmt.dataBytes / this.bytesPerFrame);
    return Math.ceil(sampleFrames / FRAME_SAMPLES);
  }

  readFrame(): Float32Array | null {
    if (this.closed) return null;
    const dataEnd = this.fmt.dataStart + this.fmt.dataBytes;
    const out = new Float32Array(FRAME_SAMPLES);
    let written = 0;
    while (written < FRAME_SAMPLES && this.carry.length > 0) {
      out[written++] = this.carry.shift()!;
    }
    while (written < FRAME_SAMPLES) {
      if (this.nextByte >= dataEnd) break;
      if (this.nextByte >= this.win.size && this.win.size < dataEnd) {
        throw new Error('WAV data chunk truncated (header declares more bytes than the file holds)');
      }
      const remaining = Math.min(dataEnd, this.win.size) - this.nextByte;
      const want = Math.min(remaining, FRAME_SAMPLES * this.bytesPerFrame * 4);
      const bytes = this.win.read(this.nextByte, this.nextByte + want);
      this.nextByte += bytes.length;
      const usable = bytes.length - (bytes.length % this.bytesPerFrame);
      const dv = new DataView(bytes.buffer, bytes.byteOffset, usable);
      const ch = this.fmt.channels;
      for (let off = 0; off < usable; off += this.bytesPerFrame) {
        let acc = 0;
        for (let c = 0; c < ch; c++) acc += dv.getInt16(off + c * 2, true);
        this.carry.push(acc / ch / 32768);
      }
      while (written < FRAME_SAMPLES && this.carry.length > 0) {
        out[written++] = this.carry.shift()!;
      }
    }
    if (written === 0 && this.carry.length === 0) {
      this.closed = true;
      return null;
    }
    if (this.nextByte >= Math.min(dataEnd, this.win.size) && this.carry.length === 0) {
      this.closed = true;
    }
    return written === FRAME_SAMPLES ? out : out.subarray(0, written);
  }

  close(): void {
    this.closed = true;
    this.carry = [];
  }
}
