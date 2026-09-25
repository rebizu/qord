// @qord/bot-media core tests (bot-file-playback_20260925 phase 1): the
// PcmSource contract and the WavPcmSource 16-bit core — hand-built WAV
// buffers, no fixtures on disk. Phase 2 extends to other bit depths,
// EXTENSIBLE headers, and arbitrary-rate resampling.
import { PcmSource, WavPcmSource, PCM_SOURCE_RATE, FRAME_SAMPLES, MemoryByteWindow } from '../src/index';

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

/** Builds a minimal WAV (PCM 16-bit) from raw sample values. */
function wav16(channels: number, sampleRate: number, samples: Int16Array): Uint8Array {
  const bytesPerSample = 2;
  const dataBytes = samples.length * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataBytes);
  const dv = new DataView(buf);
  const str = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true); // fmt chunk size
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, channels, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * channels * bytesPerSample, true);
  dv.setUint16(32, channels * bytesPerSample, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < samples.length; i++) {
    dv.setInt16(off, samples[i], true);
    off += 2;
  }
  return new Uint8Array(buf);
}

function main(): number {
  console.log('@qord/bot-media contract + 16-bit WAV core');

  // --- contract constants align with the voice pipeline
  check(PCM_SOURCE_RATE === 16000, 'PCM_SOURCE_RATE is 16 kHz (MULTIRATE.sampleRate)');
  check(FRAME_SAMPLES === 1600, 'FRAME_SAMPLES is 1600 (100 ms at 16 kHz)');

  // --- 16-bit mono @16 kHz: pull frames until EOS
  const mono = new Int16Array(4000);
  for (let i = 0; i < mono.length; i++) mono[i] = Math.round(Math.sin((i / 40) * Math.PI * 2) * 16000);
  const src = new WavPcmSource(new MemoryByteWindow(wav16(1, 16000, mono)));
  check(src instanceof WavPcmSource, 'WavPcmSource constructs from a byte window');
  const asContract: PcmSource = src; // assignability IS the contract test
  check(asContract.frames === Math.ceil(4000 / FRAME_SAMPLES), 'frames = ceil(samples / FRAME_SAMPLES)');
  const f0 = src.readFrame();
  check(f0 !== null && f0.length === FRAME_SAMPLES, 'first frame is a full 1600 samples');
  check(f0 !== null && Math.abs(f0[0] - mono[0] / 32768) < 1e-6, 'sample 0 normalized to [-1,1) as int16/32768');
  check(f0 !== null && Math.abs(f0[1599] - mono[1599] / 32768) < 1e-6, 'frame values match source samples');
  let pulled = 1;
  while (src.readFrame() !== null) pulled++;
  check(pulled === 3, `pulls until EOS: 4000 samples = 2 full + 1 partial (got ${pulled})`);
  check(src.readFrame() === null, 'readFrame returns null after EOS (stable)');
  src.close();
  check(true, 'close() is safe after EOS');

  // --- stereo 16-bit @16 kHz: mean downmix
  const stereo = new Int16Array(3200); // 1600 L/R pairs
  for (let i = 0; i < 1600; i++) {
    stereo[i * 2] = 8000; // L
    stereo[i * 2 + 1] = -4000; // R
  }
  const src2 = new WavPcmSource(new MemoryByteWindow(wav16(2, 16000, stereo)));
  check(src2.frames === 1, 'stereo 3200 samples/2ch = 1600 mono samples = 1 frame');
  const f = src2.readFrame();
  check(f !== null && Math.abs(f[0] - (8000 + -4000) / 2 / 32768) < 1e-6, 'downmix is the mean of L and R');

  // --- malformed input fails loudly
  check(throws(() => new WavPcmSource(new MemoryByteWindow(new Uint8Array(64)))), 'non-RIFF bytes are rejected');
  const trunc = wav16(1, 16000, mono).slice(0, 44 + 100); // data chunk truncated
  const src3 = new WavPcmSource(new MemoryByteWindow(trunc));
  check(throws(() => src3.readFrame()), 'truncated data chunk errors on read, never returns garbage');

  console.log(failures === 0 ? 'BOT-MEDIA CORE TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
process.exit(main());
