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

// src/resample.ts
var LinearResampler = class {
  constructor(fromRate, toRate) {
    this.fromRate = fromRate;
    this.toRate = toRate;
    if (!(fromRate > 0) || !(toRate > 0)) throw new Error("resampler rates must be positive");
    this.step = fromRate / toRate;
  }
  step;
  last = null;
  /** Fractional position between last and next input sample, in input samples. */
  pos = 0;
  /** Feed native-rate samples; emissions go to the callback. */
  push(samples, emit) {
    for (let i = 0; i < samples.length; i++) {
      const cur = samples[i];
      if (this.last === null) {
        this.last = cur;
        emit(cur);
        this.pos = this.step;
        continue;
      }
      while (this.pos <= 1) {
        emit(this.last + (cur - this.last) * this.pos);
        this.pos += this.step;
      }
      this.last = cur;
      this.pos -= 1;
    }
  }
  /** End of input: hold the final sample for any remaining sub-step. */
  flush(emit) {
    if (this.last !== null && this.pos <= 1) {
      emit(this.last);
      this.pos += this.step;
    }
    this.last = null;
  }
};

// src/wav.ts
var TAG = (bytes, off) => String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
var FORMAT_PCM = 1;
var FORMAT_FLOAT = 3;
var FORMAT_EXTENSIBLE = 65534;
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
      const fmtBytes = win.read(body, Math.min(body + Math.min(chunkSize, 64), win.size));
      if (fmtBytes.length < 16) throw new Error("WAV fmt chunk truncated");
      const dv = new DataView(fmtBytes.buffer, fmtBytes.byteOffset, fmtBytes.byteLength);
      let audioFormat = dv.getUint16(0, true);
      if (audioFormat === FORMAT_EXTENSIBLE) {
        if (fmtBytes.length < 40) throw new Error("WAVE_FORMAT_EXTENSIBLE fmt chunk truncated");
        audioFormat = dv.getUint16(24, true);
      }
      fmt = {
        audioFormat,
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
    if (this.fmt.audioFormat !== FORMAT_PCM && this.fmt.audioFormat !== FORMAT_FLOAT) {
      throw new Error(`unsupported WAV encoding ${this.fmt.audioFormat} (readers cover PCM 16/24/32-bit and 32-bit float)`);
    }
    if (this.fmt.audioFormat === FORMAT_FLOAT ? this.fmt.bitsPerSample !== 32 : ![16, 24, 32].includes(this.fmt.bitsPerSample)) {
      throw new Error(`unsupported WAV bit depth ${this.fmt.bitsPerSample} for format ${this.fmt.audioFormat}`);
    }
    if (this.fmt.channels < 1 || this.fmt.channels > 8) {
      throw new Error(`unsupported WAV channel count ${this.fmt.channels}`);
    }
    this.bytesPerFrame = this.fmt.bitsPerSample / 8 * this.fmt.channels;
    this.resampler = this.fmt.sampleRate === PCM_SOURCE_RATE ? null : new LinearResampler(this.fmt.sampleRate, PCM_SOURCE_RATE);
    this.nextByte = this.fmt.dataStart;
  }
  fmt;
  bytesPerFrame;
  /** Byte offset of the next unread sample inside the window. */
  nextByte;
  /** Native-rate mono samples decoded but not yet fed to the resampler. */
  native = [];
  /** 16 kHz samples produced by the resampler, awaiting frame assembly. */
  emitQ = [];
  resampler;
  flushed = false;
  closed = false;
  /** Mono sample count after downmix/resample (approximate at odd rates). */
  get frames() {
    const sampleFrames = Math.floor(this.fmt.dataBytes / this.bytesPerFrame);
    const mono = this.resampler ? Math.round(sampleFrames * PCM_SOURCE_RATE / this.fmt.sampleRate) : sampleFrames;
    return Math.ceil(mono / FRAME_SAMPLES);
  }
  /** Decodes window bytes to native-rate mono samples (mean downmix). */
  decodeInto(out) {
    const dataEnd = this.fmt.dataStart + this.fmt.dataBytes;
    if (this.nextByte >= dataEnd) return;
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
    const bits = this.fmt.bitsPerSample;
    const float = this.fmt.audioFormat === FORMAT_FLOAT;
    for (let off = 0; off < usable; off += this.bytesPerFrame) {
      let acc = 0;
      for (let c = 0; c < ch; c++) {
        const o = off + c * (bits / 8);
        acc += float ? dv.getFloat32(o, true) : bits === 16 ? dv.getInt16(o, true) / 32768 : bits === 24 ? signExtend24(dv, o) / 8388608 : dv.getInt32(o, true) / 2147483648;
      }
      out.push(acc / ch);
    }
  }
  /** Guarantees emitQ has fresh material or signals true end-of-data. */
  produce() {
    if (this.emitQ.length > 0) return true;
    if (this.nextByte < this.fmt.dataStart + this.fmt.dataBytes) {
      this.native.length = 0;
      this.decodeInto(this.native);
      const emit = (s) => {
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
  readFrame() {
    if (this.closed) return null;
    const out = new Float32Array(FRAME_SAMPLES);
    let written = 0;
    while (written < FRAME_SAMPLES && this.produce()) {
      while (written < FRAME_SAMPLES && this.emitQ.length > 0) {
        out[written++] = this.emitQ.shift();
      }
    }
    if (written === 0) {
      this.closed = true;
      return null;
    }
    if (written < FRAME_SAMPLES && !this.produce()) this.closed = true;
    return written === FRAME_SAMPLES ? out : out.subarray(0, written);
  }
  close() {
    this.closed = true;
    this.emitQ.length = 0;
    this.native.length = 0;
  }
};
function signExtend24(dv, off) {
  const b0 = dv.getUint8(off);
  const b1 = dv.getUint8(off + 1);
  const b2 = dv.getUint8(off + 2);
  let v = b2 << 16 | b1 << 8 | b0;
  if (b2 & 128) v -= 16777216;
  return v;
}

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
