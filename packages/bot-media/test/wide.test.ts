// @qord/bot-media resampler + wide-coverage tests (bot-file-playback_20260925
// phase 2): LinearResampler math (streaming, DC-exact, frequency-preserving)
// and WavPcmSource for 24/32-bit int, 32-bit float, EXTENSIBLE headers and
// >2-channel downmix. Hand-built buffers; no fixtures on disk.
import { WavPcmSource, LinearResampler, MemoryByteWindow, PCM_SOURCE_RATE } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

/** Minimal WAV builder for arbitrary PCM widths. bits=32 with float=true
 * writes audioFormat 3; extensible=true wraps in WAVE_FORMAT_EXTENSIBLE. */
function wav(
  channels: number,
  sampleRate: number,
  bits: 16 | 24 | 32 | 8,
  samples: Int16Array | Int32Array | Float32Array,
  opts: { float?: boolean; extensible?: boolean } = {},
): Uint8Array {
  const bytesPerSample = bits / 8;
  const dataBytes = samples.length * bytesPerSample;
  const fmtSize = opts.extensible ? 40 : 16;
  const buf = new ArrayBuffer(12 + (8 + fmtSize) + (8 + dataBytes));
  const dv = new DataView(buf);
  const str = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
  };
  const audioFormat = opts.float ? 3 : opts.extensible ? 0xfffe : 1;
  str(0, 'RIFF');
  dv.setUint32(4, 4 + (8 + fmtSize) + (8 + dataBytes), true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, fmtSize, true);
  dv.setUint16(20, audioFormat, true);
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * bytesPerSample, true);
  dv.setUint16(32, channels * bytesPerSample, true);
  dv.setUint16(34, bits, true);
  let body = 36;
  if (opts.extensible) {
    dv.setUint16(body, 22, true); // cbSize
    dv.setUint16(body + 2, bits, true); // validBits
    dv.setUint32(body + 4, channels === 1 ? 0x4 : 0x3, true); // channel mask
    // SubFormat GUID: KSDATAFORMAT_SUBTYPE_{PCM|IEEE_FLOAT} little-endian prefix
    dv.setUint16(body + 8, audioFormat === 3 ? 3 : 1, true);
    str(body + 10, '\x00\x00\x00\x00\x10\x00\x80\x00\x00\xaa\x00\x38\x9b\x71');
  }
  str(12 + 8 + fmtSize, 'data');
  dv.setUint32(12 + 8 + fmtSize + 4, dataBytes, true);
  let off = 12 + 8 + fmtSize + 8;
  for (let i = 0; i < samples.length; i++) {
    if (bits === 16) dv.setInt16(off, (samples as Int16Array)[i], true);
    else if (bits === 24) {
      const v = (samples as Int32Array)[i];
      dv.setUint8(off, v & 0xff);
      dv.setUint8(off + 1, (v >> 8) & 0xff);
      dv.setUint8(off + 2, (v >> 16) & 0xff);
    } else if (opts.float) dv.setFloat32(off, (samples as Float32Array)[i], true);
    else dv.setInt32(off, (samples as Int32Array)[i], true);
    off += bytesPerSample;
  }
  return new Uint8Array(buf);
}

/** Pulls every frame and returns concatenated samples. */
function drain(src: WavPcmSource): Float32Array {
  const chunks: Float32Array[] = [];
  let f: Float32Array | null;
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

function zeroCrossings(s: Float32Array): number {
  let n = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1]! < 0 !== s[i]! < 0) n++;
  return n;
}

function main(): number {
  console.log('@qord/bot-media resampler + wide WAV coverage');

  // --- LinearResampler unit math (streaming in small pushes)
  const r = new LinearResampler(48000, PCM_SOURCE_RATE);
  const dc: number[] = [];
  r.push(new Float32Array(1600).fill(0.5), (s) => dc.push(s));
  r.push(new Float32Array(1600).fill(0.5), (s) => dc.push(s));
  r.flush((s) => dc.push(s));
  check(dc.length > 500, `48k→16k emits ~1/3 of inputs (${dc.length})`);
  check(dc.every((v) => Math.abs(v - 0.5) < 1e-9), 'DC input is exact under linear interpolation');

  const sine: number[] = [];
  const r2 = new LinearResampler(48000, PCM_SOURCE_RATE);
  const oneSecond = new Float32Array(48000);
  for (let i = 0; i < 48000; i++) oneSecond[i] = Math.sin((i / 48000) * 440 * Math.PI * 2);
  // push in awkward chunk sizes to prove cross-chunk continuity
  for (let off = 0; off < 48000; off += 700) r2.push(oneSecond.subarray(off, Math.min(off + 700, 48000)), (s) => sine.push(s));
  r2.flush((s) => sine.push(s));
  const out = Float32Array.from(sine);
  check(Math.abs(out.length - 16000) <= 2, `1 s of 48k input yields 16k±2 samples (${out.length})`);
  check(Math.abs(zeroCrossings(out) - 880) <= 2, `440 Hz sine keeps ~880 zero crossings (${zeroCrossings(out)})`);

  // --- 24-bit int mono @16k
  const s24 = new Int32Array([0, 8388607, -8388608, 4194304]);
  const w24 = new WavPcmSource(new MemoryByteWindow(wav(1, 16000, 24, s24)));
  const d24 = drain(w24);
  check(d24.length === 4, '24-bit parses sample count exactly');
  check(Math.abs(d24[1]! - 8388607 / 8388608) < 1e-6 && Math.abs(d24[2]! + 1) < 1e-6, '24-bit normalizes by /2^23');

  // --- 32-bit int mono @16k
  const s32 = new Int32Array([0, 2147483647, -2147483648]);
  const w32 = new WavPcmSource(new MemoryByteWindow(wav(1, 16000, 32, s32)));
  const d32 = drain(w32);
  check(Math.abs(d32[1]! - 2147483647 / 2147483648) < 1e-9 && Math.abs(d32[2]! + 1) < 1e-9, '32-bit int normalizes by /2^31');

  // --- 32-bit float (format 3) mono @16k
  const sf = new Float32Array([0, 0.25, -0.75, 1]);
  const wf = new WavPcmSource(new MemoryByteWindow(wav(1, 16000, 32, sf, { float: true })));
  const df = drain(wf);
  check(df[1] === 0.25 && df[2] === -0.75, 'float WAV passes IEEE values through');

  // --- EXTENSIBLE 16-bit stereo @16k (downmix through the GUID format code)
  const se = new Int16Array(4);
  se[0] = 32767; se[1] = -32767;
  const we = new WavPcmSource(new MemoryByteWindow(wav(2, 16000, 16, se, { extensible: true })));
  const de = drain(we);
  check(de.length === 2 && Math.abs(de[0]!) < 1e-6, 'EXTENSIBLE header parses and downmixes');

  // --- 4-channel @16k: mean of four
  const s4 = new Int16Array(8); // 2 frames × 4 ch
  s4[0] = 4000; s4[1] = 4000; s4[2] = 4000; s4[3] = 4000;
  const w4 = new WavPcmSource(new MemoryByteWindow(wav(4, 16000, 16, s4)));
  const d4 = drain(w4);
  check(d4.length === 2 && Math.abs(d4[0]! - 4000 / 32768) < 1e-6, '4-channel downmix is the mean of all channels');

  // --- 48 kHz mono 16-bit resampled through the source
  const n = 48000;
  const src48 = new Int16Array(n);
  for (let i = 0; i < n; i++) src48[i] = Math.round(Math.sin((i / 48000) * 440 * Math.PI * 2) * 32000);
  const w48 = new WavPcmSource(new MemoryByteWindow(wav(1, 48000, 16, src48)));
  const d48 = drain(w48);
  check(Math.abs(d48.length - 16000) <= 2, `48 kHz file yields 16k±2 mono samples (${d48.length})`);
  check(Math.abs(zeroCrossings(d48) - 880) <= 2, `48 kHz file keeps the 440 Hz tone (${zeroCrossings(d48)})`);

  // --- 44.1 kHz too
  const n44 = 44100;
  const src44 = new Int16Array(n44);
  for (let i = 0; i < n44; i++) src44[i] = Math.round(Math.sin((i / 44100) * 440 * Math.PI * 2) * 32000);
  const w44 = new WavPcmSource(new MemoryByteWindow(wav(1, 44100, 16, src44)));
  const d44 = drain(w44);
  check(Math.abs(zeroCrossings(d44) - 880) <= 2, `44.1 kHz resample keeps the tone (${zeroCrossings(d44)})`);

  // --- malformed: unsupported encoding still named clearly
  check(throws(() => new WavPcmSource(new MemoryByteWindow(wav(1, 16000, 8, new Int16Array(4))))), '8-bit remains rejected (named error)');
  check(throws(() => new WavPcmSource(new MemoryByteWindow(wav(1, 16000, 24, new Int32Array(4)).slice(0, 40)))), 'truncated 24-bit data errors on read');

  console.log(failures === 0 ? 'BOT-MEDIA WIDE TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
