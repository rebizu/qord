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

// test/wide.test.ts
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
function wav(channels, sampleRate, bits, samples, opts = {}) {
  const bytesPerSample = bits / 8;
  const dataBytes = samples.length * bytesPerSample;
  const fmtSize = opts.extensible ? 40 : 16;
  const buf = new ArrayBuffer(12 + (8 + fmtSize) + (8 + dataBytes));
  const dv = new DataView(buf);
  const str = (off2, s) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off2 + i, s.charCodeAt(i));
  };
  const audioFormat = opts.float ? 3 : opts.extensible ? 65534 : 1;
  str(0, "RIFF");
  dv.setUint32(4, 4 + (8 + fmtSize) + (8 + dataBytes), true);
  str(8, "WAVE");
  str(12, "fmt ");
  dv.setUint32(16, fmtSize, true);
  dv.setUint16(20, audioFormat, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * bytesPerSample, true);
  dv.setUint16(32, channels * bytesPerSample, true);
  dv.setUint16(34, bits, true);
  let body = 36;
  if (opts.extensible) {
    dv.setUint16(body, 22, true);
    dv.setUint16(body + 2, bits, true);
    dv.setUint32(body + 4, channels === 1 ? 4 : 3, true);
    dv.setUint16(body + 8, audioFormat === 3 ? 3 : 1, true);
    str(body + 10, "\0\0\0\0\0\x80\0\0\xAA\x008\x9Bq");
  }
  str(12 + 8 + fmtSize, "data");
  dv.setUint32(12 + 8 + fmtSize + 4, dataBytes, true);
  let off = 12 + 8 + fmtSize + 8;
  for (let i = 0; i < samples.length; i++) {
    if (bits === 16) dv.setInt16(off, samples[i], true);
    else if (bits === 24) {
      const v = samples[i];
      dv.setUint8(off, v & 255);
      dv.setUint8(off + 1, v >> 8 & 255);
      dv.setUint8(off + 2, v >> 16 & 255);
    } else if (opts.float) dv.setFloat32(off, samples[i], true);
    else dv.setInt32(off, samples[i], true);
    off += bytesPerSample;
  }
  return new Uint8Array(buf);
}
function drain(src) {
  const chunks = [];
  let f;
  while ((f = src.readFrame()) !== null) chunks.push(f);
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
function zeroCrossings(s) {
  let n = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 !== s[i] < 0) n++;
  return n;
}
function main() {
  console.log("@qord/bot-media resampler + wide WAV coverage");
  const r = new LinearResampler(48e3, PCM_SOURCE_RATE);
  const dc = [];
  r.push(new Float32Array(1600).fill(0.5), (s) => dc.push(s));
  r.push(new Float32Array(1600).fill(0.5), (s) => dc.push(s));
  r.flush((s) => dc.push(s));
  check(dc.length > 500, `48k\u219216k emits ~1/3 of inputs (${dc.length})`);
  check(dc.every((v) => Math.abs(v - 0.5) < 1e-9), "DC input is exact under linear interpolation");
  const sine = [];
  const r2 = new LinearResampler(48e3, PCM_SOURCE_RATE);
  const oneSecond = new Float32Array(48e3);
  for (let i = 0; i < 48e3; i++) oneSecond[i] = Math.sin(i / 48e3 * 440 * Math.PI * 2);
  for (let off = 0; off < 48e3; off += 700) r2.push(oneSecond.subarray(off, Math.min(off + 700, 48e3)), (s) => sine.push(s));
  r2.flush((s) => sine.push(s));
  const out = Float32Array.from(sine);
  check(Math.abs(out.length - 16e3) <= 2, `1 s of 48k input yields 16k\xB12 samples (${out.length})`);
  check(Math.abs(zeroCrossings(out) - 880) <= 2, `440 Hz sine keeps ~880 zero crossings (${zeroCrossings(out)})`);
  const s24 = new Int32Array([0, 8388607, -8388608, 4194304]);
  const w24 = new WavPcmSource(new MemoryByteWindow(wav(1, 16e3, 24, s24)));
  const d24 = drain(w24);
  check(d24.length === 4, "24-bit parses sample count exactly");
  check(Math.abs(d24[1] - 8388607 / 8388608) < 1e-6 && Math.abs(d24[2] + 1) < 1e-6, "24-bit normalizes by /2^23");
  const s32 = new Int32Array([0, 2147483647, -2147483648]);
  const w32 = new WavPcmSource(new MemoryByteWindow(wav(1, 16e3, 32, s32)));
  const d32 = drain(w32);
  check(Math.abs(d32[1] - 2147483647 / 2147483648) < 1e-9 && Math.abs(d32[2] + 1) < 1e-9, "32-bit int normalizes by /2^31");
  const sf = new Float32Array([0, 0.25, -0.75, 1]);
  const wf = new WavPcmSource(new MemoryByteWindow(wav(1, 16e3, 32, sf, { float: true })));
  const df = drain(wf);
  check(df[1] === 0.25 && df[2] === -0.75, "float WAV passes IEEE values through");
  const se = new Int16Array(4);
  se[0] = 32767;
  se[1] = -32767;
  const we = new WavPcmSource(new MemoryByteWindow(wav(2, 16e3, 16, se, { extensible: true })));
  const de = drain(we);
  check(de.length === 2 && Math.abs(de[0]) < 1e-6, "EXTENSIBLE header parses and downmixes");
  const s4 = new Int16Array(8);
  s4[0] = 4e3;
  s4[1] = 4e3;
  s4[2] = 4e3;
  s4[3] = 4e3;
  const w4 = new WavPcmSource(new MemoryByteWindow(wav(4, 16e3, 16, s4)));
  const d4 = drain(w4);
  check(d4.length === 2 && Math.abs(d4[0] - 4e3 / 32768) < 1e-6, "4-channel downmix is the mean of all channels");
  const n = 48e3;
  const src48 = new Int16Array(n);
  for (let i = 0; i < n; i++) src48[i] = Math.round(Math.sin(i / 48e3 * 440 * Math.PI * 2) * 32e3);
  const w48 = new WavPcmSource(new MemoryByteWindow(wav(1, 48e3, 16, src48)));
  const d48 = drain(w48);
  check(Math.abs(d48.length - 16e3) <= 2, `48 kHz file yields 16k\xB12 mono samples (${d48.length})`);
  check(Math.abs(zeroCrossings(d48) - 880) <= 2, `48 kHz file keeps the 440 Hz tone (${zeroCrossings(d48)})`);
  const n44 = 44100;
  const src44 = new Int16Array(n44);
  for (let i = 0; i < n44; i++) src44[i] = Math.round(Math.sin(i / 44100 * 440 * Math.PI * 2) * 32e3);
  const w44 = new WavPcmSource(new MemoryByteWindow(wav(1, 44100, 16, src44)));
  const d44 = drain(w44);
  check(Math.abs(zeroCrossings(d44) - 880) <= 2, `44.1 kHz resample keeps the tone (${zeroCrossings(d44)})`);
  check(throws(() => new WavPcmSource(new MemoryByteWindow(wav(1, 16e3, 8, new Int16Array(4))))), "8-bit remains rejected (named error)");
  check(throws(() => new WavPcmSource(new MemoryByteWindow(wav(1, 16e3, 24, new Int32Array(4)).slice(0, 40)))), "truncated 24-bit data errors on read");
  console.log(failures === 0 ? "BOT-MEDIA WIDE TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
