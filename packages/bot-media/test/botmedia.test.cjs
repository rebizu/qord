"use strict";

// src/pcmsource.ts
var PCM_SOURCE_RATE = 16e3;
var FRAME_SAMPLES = 1600;

// src/window.ts
var MemoryByteWindow = class {
  constructor(bytes) {
    this.bytes = bytes;
  }
  get size() {
    return this.bytes.length;
  }
  read(start, end) {
    return this.bytes.subarray(start, end);
  }
};

// src/wav.ts
var TAG = (bytes, off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
function parseHeader(win) {
  const head = win.read(0, Math.min(12, win.size));
  if (head.length < 12 || TAG(head, 0) !== "RIFF" || TAG(head, 8) !== "WAVE") {
    throw new Error("not a WAV file (RIFF/WAVE magic missing)");
  }
  let off = 12;
  let fmt = null;
  let dataStart = -1;
  let dataBytes = -1;
  while (off + 8 <= win.size) {
    const idBytes = win.read(off, off + 8);
    const id = TAG(idBytes, 0);
    const chunkSize = new DataView(idBytes.buffer, idBytes.byteOffset + 4, 4).getUint32(0, true);
    const body = off + 8;
    if (id === "fmt ") {
      const fmtBytes = win.read(body, Math.min(body + Math.min(chunkSize, 40), win.size));
      if (fmtBytes.length < 16) throw new Error("WAV fmt chunk truncated");
      const dv = new DataView(fmtBytes.buffer, fmtBytes.byteOffset, fmtBytes.byteLength);
      fmt = {
        audioFormat: dv.getUint16(0, true),
        channels: dv.getUint16(2, true),
        sampleRate: dv.getUint32(4, true),
        bitsPerSample: dv.getUint16(14, true)
      };
    } else if (id === "data") {
      dataStart = body;
      dataBytes = chunkSize;
    }
    off = body + chunkSize + chunkSize % 2;
  }
  if (fmt === null) throw new Error("WAV fmt chunk missing");
  if (dataStart < 0) throw new Error("WAV data chunk missing");
  return { ...fmt, dataStart, dataBytes };
}
var WavPcmSource = class {
  constructor(win) {
    this.win = win;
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
    this.bytesPerFrame = this.fmt.bitsPerSample / 8 * this.fmt.channels;
    if (this.fmt.sampleRate !== PCM_SOURCE_RATE) {
      throw new Error(`resampling ${this.fmt.sampleRate} Hz to 16 kHz lands in phase 2; use a 16 kHz file for now`);
    }
    this.nextByte = this.fmt.dataStart;
  }
  fmt;
  bytesPerFrame;
  /** Byte offset of the next unread sample inside the window. */
  nextByte;
  /** Downmixed mono samples waiting to fill a frame (crosses reads). */
  carry = [];
  closed = false;
  /** Mono sample count after downmix (one sample per interleaved frame). */
  get frames() {
    const sampleFrames = Math.floor(this.fmt.dataBytes / this.bytesPerFrame);
    return Math.ceil(sampleFrames / FRAME_SAMPLES);
  }
  readFrame() {
    if (this.closed) return null;
    const dataEnd = this.fmt.dataStart + this.fmt.dataBytes;
    const out = new Float32Array(FRAME_SAMPLES);
    let written = 0;
    while (written < FRAME_SAMPLES && this.carry.length > 0) {
      out[written++] = this.carry.shift();
    }
    while (written < FRAME_SAMPLES) {
      if (this.nextByte >= dataEnd) break;
      if (this.nextByte >= this.win.size && this.win.size < dataEnd) {
        throw new Error("WAV data chunk truncated (header declares more bytes than the file holds)");
      }
      const remaining = Math.min(dataEnd, this.win.size) - this.nextByte;
      const want = Math.min(remaining, FRAME_SAMPLES * this.bytesPerFrame * 4);
      const bytes = this.win.read(this.nextByte, this.nextByte + want);
      this.nextByte += bytes.length;
      const usable = bytes.length - bytes.length % this.bytesPerFrame;
      const dv = new DataView(bytes.buffer, bytes.byteOffset, usable);
      const ch = this.fmt.channels;
      for (let off = 0; off < usable; off += this.bytesPerFrame) {
        let acc = 0;
        for (let c = 0; c < ch; c++) acc += dv.getInt16(off + c * 2, true);
        this.carry.push(acc / ch / 32768);
      }
      while (written < FRAME_SAMPLES && this.carry.length > 0) {
        out[written++] = this.carry.shift();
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
  close() {
    this.closed = true;
    this.carry = [];
  }
};

// test/botmedia.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function throws(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
function wav16(channels, sampleRate, samples) {
  const bytesPerSample = 2;
  const dataBytes = samples.length * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(buf);
  const str = (off2, s) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off2 + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  dv.setUint32(4, 36 + dataBytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * bytesPerSample, true);
  dv.setUint16(32, channels * bytesPerSample, true);
  dv.setUint16(34, 16, true);
  str(36, "data");
  dv.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    dv.setInt16(off, samples[i], true);
    off += 2;
  }
  return new Uint8Array(buf);
}
function main() {
  console.log("@qord/bot-media contract + 16-bit WAV core");
  check(PCM_SOURCE_RATE === 16e3, "PCM_SOURCE_RATE is 16 kHz (MULTIRATE.sampleRate)");
  check(FRAME_SAMPLES === 1600, "FRAME_SAMPLES is 1600 (100 ms at 16 kHz)");
  const mono = new Int16Array(4e3);
  for (let i = 0; i < mono.length; i++) mono[i] = Math.round(Math.sin(i / 40 * Math.PI * 2) * 16e3);
  const src = new WavPcmSource(new MemoryByteWindow(wav16(1, 16e3, mono)));
  check(src instanceof WavPcmSource, "WavPcmSource constructs from a byte window");
  const asContract = src;
  check(asContract.frames === Math.ceil(4e3 / FRAME_SAMPLES), "frames = ceil(samples / FRAME_SAMPLES)");
  const f0 = src.readFrame();
  check(f0 !== null && f0.length === FRAME_SAMPLES, "first frame is a full 1600 samples");
  check(f0 !== null && Math.abs(f0[0] - mono[0] / 32768) < 1e-6, "sample 0 normalized to [-1,1) as int16/32768");
  check(f0 !== null && Math.abs(f0[1599] - mono[1599] / 32768) < 1e-6, "frame values match source samples");
  let pulled = 1;
  while (src.readFrame() !== null) pulled++;
  check(pulled === 3, `pulls until EOS: 4000 samples = 2 full + 1 partial (got ${pulled})`);
  check(src.readFrame() === null, "readFrame returns null after EOS (stable)");
  src.close();
  check(true, "close() is safe after EOS");
  const stereo = new Int16Array(3200);
  for (let i = 0; i < 1600; i++) {
    stereo[i * 2] = 8e3;
    stereo[i * 2 + 1] = -4e3;
  }
  const src2 = new WavPcmSource(new MemoryByteWindow(wav16(2, 16e3, stereo)));
  check(src2.frames === 1, "stereo 3200 samples/2ch = 1600 mono samples = 1 frame");
  const f = src2.readFrame();
  check(f !== null && Math.abs(f[0] - (8e3 + -4e3) / 2 / 32768) < 1e-6, "downmix is the mean of L and R");
  check(throws(() => new WavPcmSource(new MemoryByteWindow(new Uint8Array(64)))), "non-RIFF bytes are rejected");
  const trunc = wav16(1, 16e3, mono).slice(0, 44 + 100);
  const src3 = new WavPcmSource(new MemoryByteWindow(trunc));
  check(throws(() => src3.readFrame()), "truncated data chunk errors on read, never returns garbage");
  console.log(failures === 0 ? "BOT-MEDIA CORE TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
