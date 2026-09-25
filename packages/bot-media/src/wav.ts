/**
 * Native streaming WAV reader (bot-file-playback_20260925): parses the RIFF
 * header, then yields 16 kHz mono frames through the PcmSource contract.
 *
 * Coverage: PCM 16/24/32-bit integer + 32-bit IEEE float (format code 3),
 * WAVE_FORMAT_EXTENSIBLE via its SubFormat GUID, multichannel mean-downmix,
 * linear resampling of any declared rate to 16 kHz. Chunk-based layout means
 * data is pulled from the ByteWindow on demand — multi-hour files never load
 * fully into memory. Malformed files throw named errors, never garbage.
 */

import { PcmSource, PCM_SOURCE_RATE, FRAME_SAMPLES } from './pcmsource';
import { ByteWindow } from './window';
import { LinearResampler } from './resample';

const TAG = (bytes: Uint8Array, off: number): string =>
  String.fromCharCode(bytes[off]!, bytes[off + 1]!, bytes[off + 2]!, bytes[off + 3]!);

const FORMAT_PCM = 1;
const FORMAT_FLOAT = 3;
const FORMAT_EXTENSIBLE = 0xfffe;

interface WavFormat {
  /** Normalized format code: FORMAT_PCM or FORMAT_FLOAT. */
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
      const fmtBytes = win.read(body, Math.min(body + Math.min(chunkSize, 64), win.size));
      if (fmtBytes.length < 16) throw new Error('WAV fmt chunk truncated');
      const dv = new DataView(fmtBytes.buffer, fmtBytes.byteOffset, fmtBytes.byteLength);
      let audioFormat = dv.getUint16(0, true);
      if (audioFormat === FORMAT_EXTENSIBLE) {
        // SubFormat GUID's first u16 carries the effective format code.
        if (fmtBytes.length < 40) throw new Error('WAVE_FORMAT_EXTENSIBLE fmt chunk truncated');
        audioFormat = dv.getUint16(24, true);
      }
      fmt = {
        audioFormat,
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
  /** Native-rate mono samples decoded but not yet fed to the resampler. */
  private readonly native: number[] = [];
  /** 16 kHz samples produced by the resampler, awaiting frame assembly. */
  private readonly emitQ: number[] = [];
  private readonly resampler: LinearResampler | null;
  private flushed = false;
  private closed = false;

  constructor(private readonly win: ByteWindow) {
    this.fmt = parseHeader(win);
    if (this.fmt.audioFormat !== FORMAT_PCM && this.fmt.audioFormat !== FORMAT_FLOAT) {
      throw new Error(`unsupported WAV encoding ${this.fmt.audioFormat} (readers cover PCM 16/24/32-bit and 32-bit float)`);
    }
    if (this.fmt.audioFormat === FORMAT_FLOAT ? this.fmt.bitsPerSample !== 32 : ![16, 24, 32].includes(this.fmt.bitsPerSample)) {
      throw new Error(`unsupported WAV bit depth ${this.fmt.bitsPerSample} for format ${this.fmt.audioFormat}`);
    }
    if (this.fmt.channels < 1 || this.fmt.channels > 8) {
      throw new Error(`unsupported WAV channel count ${this.fmt.channels}`);
    }
    this.bytesPerFrame = (this.fmt.bitsPerSample / 8) * this.fmt.channels;
    this.resampler = this.fmt.sampleRate === PCM_SOURCE_RATE ? null : new LinearResampler(this.fmt.sampleRate, PCM_SOURCE_RATE);
    this.nextByte = this.fmt.dataStart;
  }

  /** Mono sample count after downmix/resample (approximate at odd rates). */
  get frames(): number {
    const sampleFrames = Math.floor(this.fmt.dataBytes / this.bytesPerFrame);
    const mono = this.resampler ? Math.round((sampleFrames * PCM_SOURCE_RATE) / this.fmt.sampleRate) : sampleFrames;
    return Math.ceil(mono / FRAME_SAMPLES);
  }

  /** Decodes window bytes to native-rate mono samples (mean downmix). */
  private decodeInto(out: number[]): void {
    const dataEnd = this.fmt.dataStart + this.fmt.dataBytes;
    if (this.nextByte >= dataEnd) return;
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
    const bits = this.fmt.bitsPerSample;
    const float = this.fmt.audioFormat === FORMAT_FLOAT;
    for (let off = 0; off < usable; off += this.bytesPerFrame) {
      let acc = 0;
      for (let c = 0; c < ch; c++) {
        const o = off + c * (bits / 8);
        acc += float
          ? dv.getFloat32(o, true)
          : bits === 16
            ? dv.getInt16(o, true) / 32768
            : bits === 24
              ? signExtend24(dv, o) / 8388608
              : dv.getInt32(o, true) / 2147483648;
      }
      out.push(acc / ch);
    }
  }

  /** Guarantees emitQ has fresh material or signals true end-of-data. */
  private produce(): boolean {
    if (this.emitQ.length > 0) return true;
    if (this.nextByte < this.fmt.dataStart + this.fmt.dataBytes) {
      this.native.length = 0;
      this.decodeInto(this.native);
      const emit = (s: number): void => {
        this.emitQ.push(s);
      };
      if (this.resampler) this.resampler.push(this.native, emit);
      else for (const s of this.native) emit(s);
      if (this.emitQ.length > 0) return true;
    }
    if (!this.flushed) {
      this.flushed = true;
      if (this.resampler) this.resampler.flush((s) => this.emitQ.push(s));
      if (this.emitQ.length > 0) return true;
    }
    return false;
  }

  readFrame(): Float32Array | null {
    if (this.closed) return null;
    const out = new Float32Array(FRAME_SAMPLES);
    let written = 0;
    while (written < FRAME_SAMPLES && this.produce()) {
      while (written < FRAME_SAMPLES && this.emitQ.length > 0) {
        out[written++] = this.emitQ.shift()!;
      }
    }
    if (written === 0) {
      this.closed = true;
      return null;
    }
    if (written < FRAME_SAMPLES && !this.produce()) this.closed = true;
    return written === FRAME_SAMPLES ? out : out.subarray(0, written);
  }

  close(): void {
    this.closed = true;
    this.emitQ.length = 0;
    this.native.length = 0;
  }
}

/** Little-endian 3-byte signed integer. */
function signExtend24(dv: DataView, off: number): number {
  const b0 = dv.getUint8(off);
  const b1 = dv.getUint8(off + 1);
  const b2 = dv.getUint8(off + 2);
  let v = (b2 << 16) | (b1 << 8) | b0;
  if (b2 & 0x80) v -= 0x1000000;
  return v;
}
