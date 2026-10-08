// QovWasmEncoder — the WASM-path encoder with QovEncoder's public surface
// (Phase 2, wasm-encoder_20261008).
//
// Scope: the configuration video-sender.ts actually publishes — YUV420
// colorspace, lossy (quality < 100), LZ4 chunk compression, no motion, no
// exp-Golomb, no structured P-frames, no intra-refresh, no intra-DCT
// keyframes, no alpha, no audio. Anything outside that throws an honest
// error (callers fall back to the TS encoder — never a half-supported
// path).
//
// Byte-flow parity contract (pinned by test/parity.test.ts):
// - keyframes: writeSync → rgbaToYuv420Planes → quantizePlane → the
//   QOI-style per-plane keyframe coder → end marker → LZ4 chunk (the KF
//   path is cheap and stays TS);
// - P-frames: planes → quantizePlane → PlanePFrameCoder (WASM SIMD128:
//   residual, skip threshold, FDCT/quant+RLE/dequant/IDCT, reconstruction)
//   per plane → end marker → LZ4 chunk; reconstructed planes become the
//   next reference (drift protection, same as TS);
// - the TS encoder in @qord/qov is untouched and remains the conformance
//   reference + runtime fallback.

import {
  chromaPlaneDims,
  deriveLossyParams,
  lz4Compress,
  rgbaToYuv420Planes,
  DEFAULT_QUANT_CHROMA,
  DEFAULT_QUANT_LUMA,
  QOV_CHUNK_AUDIO,
  QOV_CHUNK_AUDIO_FLAG_OPUS,
  QOV_CHUNK_FLAG_COMPRESSED,
  QOV_CHUNK_FLAG_DCT_BLOCKS,
  QOV_CHUNK_FLAG_YUV,
  QOV_CHUNK_KEYFRAME,
  QOV_CHUNK_PFRAME,
  QOV_CHUNK_SYNC,
  QOV_COLORSPACE_YUV420,
  QOV_FLAG_DCT_ENABLED,
  QOV_FLAG_HAS_ALPHA,
  QOV_FLAG_HAS_INDEX,
  QOV_FLAG_HAS_MOTION,
  QOV_FLAG_INTRA_DCT_KF,
  QOV_FLAG_INTRA_REFRESH,
  QOV_FLAG_LOSSY_MODE,
  QOV_VERSION_LOSSY,
  type LossyParams,
} from '@qord/qov';

// The generated wasm-pack glue (pkg/, gitignored) — typed locally so the
// package never depends on generated .d.ts artifacts.
export interface PlanePFrameCoderLike {
  encode(
    curr: Uint8Array,
    prev: Uint8Array,
    w: number,
    h: number,
    quant: Uint8Array,
    scale: number,
    opType: number,
    qpCurrent: number,
    qpDelta: number,
  ): void;
  out_len(): number;
  out_copy(dst: Uint8Array): number;
  next_copy(dst: Uint8Array): number;
}

export interface WasmGlue {
  PlanePFrameCoder: new () => PlanePFrameCoderLike;
  build_info(): string;
}

let glue: WasmGlue | null = null;

/** Loads + validates the WASM module through the entry point's loader.
 * Resolves false when WebAssembly or SIMD128 is unavailable (old Safari)
 * — callers fall back to the TS encoder. Idempotent; feature-detected,
 * never UA-sniffed. The node main (src/index.ts) and the browser entry
 * (browser.ts) wire their own loaders; this core stays free of node
 * builtins so the browser bundle can import it. */
export async function initQovWasmWith(
  load: () => Promise<WasmGlue | null> | WasmGlue | null,
): Promise<boolean> {
  if (glue) return true;
  try {
    glue = await load();
    if (!glue) return false;
    glue.build_info();
    return true;
  } catch {
    glue = null;
    return false;
  }
}

/** True when the WASM module is loaded AND its SIMD128 code validated. */
export function wasmAvailable(): boolean {
  return glue !== null;
}

// -- small local byte sink (QovEncoder's GrowableBuffer, write side only) --
class ByteSink {
  private buf: Uint8Array;
  private len = 0;

  constructor(cap = 1 << 16) {
    this.buf = new Uint8Array(cap);
  }

  private ensure(extra: number): void {
    if (this.len + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  u8(v: number): void {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
  }

  u16(v: number): void {
    this.u8((v >> 8) & 0xff);
    this.u8(v & 0xff);
  }

  u32(v: number): void {
    this.u8((v >> 24) & 0xff);
    this.u8((v >> 16) & 0xff);
    this.u8((v >> 8) & 0xff);
    this.u8(v & 0xff);
  }

  bytes(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.len);
  }

  reset(): void {
    this.len = 0;
  }
}

function quantizePlane(plane: Uint8Array, quantStep: number): Uint8Array {
  if (quantStep <= 1) return plane;
  const out = new Uint8Array(plane.length);
  for (let i = 0; i < plane.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(plane[i] / quantStep) * quantStep));
  }
  return out;
}

// Per-plane DCT op types (qov-types.ts): luma 0x50, chroma 0x51.
const QOV_OP_DCT_Y = 0x50;
const QOV_OP_DCT_UV = 0x51;

export class QovWasmEncoder {
  private readonly width: number;
  private readonly height: number;
  private readonly frameRateNum: number;
  private readonly frameRateDen: number;
  private readonly flags: number;
  private readonly compressionEnabled: boolean;
  private quality: number;
  private lossyParams: LossyParams;
  private readonly dctQpBase: number;
  private readonly audioChannels: number;
  private readonly audioRate: number;
  private readback: Uint8Array;

  private header: Uint8Array | null = null;
  private main = new ByteSink(1 << 20);
  private frame = new ByteSink(1 << 18);
  private frameCount = 0;
  private prevY: Uint8Array | null = null;
  private prevU: Uint8Array | null = null;
  private prevV: Uint8Array | null = null;

  private coderY: PlanePFrameCoderLike | null = null;
  private coderUv: PlanePFrameCoderLike | null = null;

  onChunk?: (chunk: Uint8Array, chunkType: number) => void;

  // Same positional signature as QovEncoder (video-sender.ts call shape).
  constructor(
    width: number,
    height: number,
    frameRateNum = 30,
    frameRateDen = 1,
    flags = QOV_FLAG_HAS_INDEX,
    colorspace = QOV_COLORSPACE_YUV420,
    compressionEnabled = true,
    quality?: number,
    customParams?: LossyParams,
    audioChannels = 0,
    audioRate = 0,
    rangeCoding = false,
    structuredPFrames = false,
  ) {
    if (!glue) {
      throw new Error('QovWasmEncoder: WASM module not loaded — call initQovWasm() first');
    }
    if (colorspace !== QOV_COLORSPACE_YUV420) {
      throw new Error(
        `QovWasmEncoder: colorspace 0x${colorspace.toString(16)} unsupported — YUV420 (0x10) only`,
      );
    }
    if (rangeCoding || structuredPFrames) {
      throw new Error('QovWasmEncoder: rangeCoding/structuredPFrames unsupported in v1');
    }
    if ((flags & (QOV_FLAG_HAS_MOTION | QOV_FLAG_INTRA_DCT_KF | QOV_FLAG_INTRA_REFRESH)) !== 0) {
      throw new Error('QovWasmEncoder: motion/intraDctKeyframes/intraRefresh unsupported in v1');
    }
    if ((flags & QOV_FLAG_HAS_ALPHA) !== 0) {
      throw new Error('QovWasmEncoder: alpha unsupported in v1');
    }
    // Audio fields ride the header HONESTLY (the combined publisher's CONFIG
    // must declare channels/rate or players can't extract the mic) — Opus
    // windows interleave via encodeAudioOpus. QOA (PCM) stays TS-only.
    if (audioChannels > 0 && audioRate <= 0) {
      throw new Error('QovWasmEncoder: audioChannels requires audioRate');
    }
    const lossyMode = (quality !== undefined && quality < 100) || customParams !== undefined;
    if (!lossyMode) {
      throw new Error('QovWasmEncoder: lossless mode unsupported — WASM path is lossy-only in v1');
    }
    this.quality = quality ?? 0;
    this.lossyParams = customParams ?? deriveLossyParams(this.quality);
    this.dctQpBase = this.lossyParams.dctQp;
    this.width = width;
    this.height = height;
    this.frameRateNum = frameRateNum;
    this.frameRateDen = frameRateDen;
    this.audioChannels = audioChannels;
    this.audioRate = audioRate;
    this.compressionEnabled = compressionEnabled;
    this.flags = flags | QOV_FLAG_LOSSY_MODE | QOV_FLAG_DCT_ENABLED;
    this.readback = new Uint8Array(width * height * 2);
    this.writeHeaderBytes();
  }

  private scale(): number {
    return 1.0 / (0.1 + this.lossyParams.dctQp * 0.1);
  }

  private coder(op: number): PlanePFrameCoderLike {
    if (op === QOV_OP_DCT_Y) {
      this.coderY ??= new glue!.PlanePFrameCoder();
      return this.coderY;
    }
    this.coderUv ??= new glue!.PlanePFrameCoder();
    return this.coderUv;
  }

  private writeHeaderBytes(): void {
    // Mirrors QovEncoder.writeHeader byte-for-byte (32-byte lossy header).
    const b = new ByteSink(64);
    for (const c of [0x71, 0x6f, 0x76, 0x66]) b.u8(c); // "qovf"
    b.u8(QOV_VERSION_LOSSY);
    b.u8(this.flags);
    b.u16(this.width);
    b.u16(this.height);
    b.u16(this.frameRateNum);
    b.u16(this.frameRateDen);
    b.u32(0); // totalFrames placeholder
    b.u8(this.audioChannels);
    b.u8((this.audioRate >> 16) & 0xff); // audioRate hi
    b.u8((this.audioRate >> 8) & 0xff); // audioRate mid
    b.u8(this.audioRate & 0xff); // audioRate lo
    b.u8(QOV_COLORSPACE_YUV420);
    b.u8(this.quality);
    b.u8(this.lossyParams.yQuant);
    b.u8(this.lossyParams.uvQuant);
    b.u8(this.lossyParams.temporalThresh);
    b.u8(this.lossyParams.dctQp);
    b.u32(0); // reserved
    this.header = b.toUint8Array();
    this.main.bytes(this.header);
  }

  writeHeader(): void {
    // The header is written at construction (the constructor computes the
    // lossy flags the header encodes); kept for QovEncoder call-shape
    // compatibility only.
  }

  headerBytes(): Uint8Array {
    return this.header!.slice();
  }

  private writeSync(frameNumber: number, timestamp: number): void {
    const sync = new ByteSink(32);
    sync.u8(QOV_CHUNK_SYNC);
    sync.u8(0x00);
    sync.u32(8);
    sync.u32(timestamp);
    sync.u8(0x51); // 'Q'
    sync.u8(0x4f); // 'O'
    sync.u8(0x56); // 'V'
    sync.u8(0x53); // 'S'
    sync.u32(frameNumber);
    const bytes = sync.toUint8Array();
    this.main.bytes(bytes);
    this.onChunk?.(bytes, QOV_CHUNK_SYNC);
  }

  private writeEndMarker(): void {
    for (let i = 0; i < 7; i++) this.frame.u8(0x00);
    this.frame.u8(0x01);
  }

  private finishFrameData(chunkType: number, baseFlags: number, timestamp: number): void {
    const frameData = this.frame.toUint8Array();
    this.frame.reset();
    const uncompressedSize = frameData.length;

    const compressed = this.compressionEnabled ? lz4Compress(frameData) : null;
    const chunk = new ByteSink(uncompressedSize + 32);
    if (compressed) {
      chunk.u8(chunkType);
      chunk.u8(baseFlags | QOV_CHUNK_FLAG_COMPRESSED);
      chunk.u32(compressed.length + 4); // +4 for the uncompressed size word
      chunk.u32(timestamp);
      chunk.u32(uncompressedSize);
      chunk.bytes(compressed);
    } else {
      chunk.u8(chunkType);
      chunk.u8(baseFlags);
      chunk.u32(uncompressedSize);
      chunk.u32(timestamp);
      chunk.bytes(frameData);
    }
    const bytes = chunk.toUint8Array();
    this.main.bytes(bytes);
    this.onChunk?.(bytes, chunkType);
  }

  // QOI-style per-plane keyframe coder (encodeYuvPlaneKeyframe port — the
  // shipped keyframe path: cheap, stays TS).
  private encodeYuvPlaneKeyframe(plane: Uint8Array): void {
    const size = plane.length;
    let prevVal = 0;
    let run = 0;
    const index: number[] = new Array(64).fill(-1);
    for (let i = 0; i < size; i++) {
      const val = plane[i];
      if (val === prevVal) {
        run++;
        if (run === 62 || i === size - 1) {
          this.frame.u8(0xc0 | (run - 1));
          run = 0;
        }
        continue;
      }
      if (run > 0) {
        this.frame.u8(0xc0 | (run - 1));
        run = 0;
      }
      const idx = (val * 3) % 64;
      if (index[idx] === val && i > 0) {
        this.frame.u8(idx);
      } else {
        const d = val - prevVal;
        if (d >= -8 && d <= 7) {
          this.frame.u8(0x40 | ((d + 8) & 0x0f));
        } else if (d >= -32 && d <= 31) {
          this.frame.u8(0x80 | (d + 32));
        } else {
          this.frame.u8(0xfe);
          this.frame.u8(val);
        }
      }
      index[idx] = val;
      prevVal = val;
    }
  }

  encodeKeyframe(pixels: Uint8ClampedArray, timestamp: number): void {
    const frameNumber = this.frameCount++;
    this.writeSync(frameNumber, timestamp);

    const planes = rgbaToYuv420Planes(pixels, this.width, this.height, false);
    planes.yPlane = quantizePlane(planes.yPlane, this.lossyParams.yQuant);
    planes.uPlane = quantizePlane(planes.uPlane, this.lossyParams.uvQuant);
    planes.vPlane = quantizePlane(planes.vPlane, this.lossyParams.uvQuant);

    this.encodeYuvPlaneKeyframe(planes.yPlane);
    this.encodeYuvPlaneKeyframe(planes.uPlane);
    this.encodeYuvPlaneKeyframe(planes.vPlane);
    this.writeEndMarker();
    this.finishFrameData(QOV_CHUNK_KEYFRAME, QOV_CHUNK_FLAG_YUV, timestamp);

    // The quantized planes are the P-frame reference (TS precedent).
    this.prevY = planes.yPlane;
    this.prevU = planes.uPlane;
    this.prevV = planes.vPlane;
  }

  encodePFrame(pixels: Uint8ClampedArray, timestamp: number): void {
    if (!this.prevY || !this.prevU || !this.prevV) {
      this.encodeKeyframe(pixels, timestamp);
      return;
    }
    this.frameCount++;

    const planes = rgbaToYuv420Planes(pixels, this.width, this.height, false);
    planes.yPlane = quantizePlane(planes.yPlane, this.lossyParams.yQuant);
    planes.uPlane = quantizePlane(planes.uPlane, this.lossyParams.uvQuant);
    planes.vPlane = quantizePlane(planes.vPlane, this.lossyParams.uvQuant);

    const { w: uvW, h: uvH } = chromaPlaneDims(QOV_COLORSPACE_YUV420, this.width, this.height);
    const scale = this.scale();
    const qpCurrent = this.lossyParams.dctQp;
    const qpDelta = qpCurrent - this.dctQpBase;

    const code = (
      coder: PlanePFrameCoderLike,
      curr: Uint8Array,
      prev: Uint8Array,
      w: number,
      h: number,
      quant: Uint8Array,
      op: number,
    ): Uint8Array => {
      coder.encode(curr, prev, w, h, quant, scale, op, qpCurrent, qpDelta);
      // The coded stream can exceed the plane size on noise (RLE worst
      // case ~6x) — size the readback from out_len, never truncate.
      const len = coder.out_len();
      if (len > this.readback.length) this.readback = new Uint8Array(len);
      const out = this.readback.slice(0, coder.out_copy(this.readback));
      this.frame.bytes(out);
      const next = new Uint8Array(w * h);
      coder.next_copy(next);
      return next;
    };

    const nextY = code(
      this.coder(QOV_OP_DCT_Y),
      planes.yPlane,
      this.prevY,
      this.width,
      this.height,
      Uint8Array.from(DEFAULT_QUANT_LUMA),
      QOV_OP_DCT_Y,
    );
    const nextU = code(
      this.coder(QOV_OP_DCT_UV),
      planes.uPlane,
      this.prevU,
      uvW,
      uvH,
      Uint8Array.from(DEFAULT_QUANT_CHROMA),
      QOV_OP_DCT_UV,
    );
    const nextV = code(
      this.coder(QOV_OP_DCT_UV),
      planes.vPlane,
      this.prevV,
      uvW,
      uvH,
      Uint8Array.from(DEFAULT_QUANT_CHROMA),
      QOV_OP_DCT_UV,
    );

    // Reconstructed planes become the next reference (drift protection).
    this.prevY = nextY;
    this.prevU = nextU;
    this.prevV = nextV;

    this.writeEndMarker();
    this.finishFrameData(
      QOV_CHUNK_PFRAME,
      QOV_CHUNK_FLAG_YUV | QOV_CHUNK_FLAG_DCT_BLOCKS,
      timestamp,
    );
  }

  /** Mid-stream quality move (honest-adaptation seam): re-derives the
   * lossy params; subsequent frames quantize at the new tables and the
   * per-block qp-delta byte tells the decoder. The CONFIG header keeps the
   * stream's BASE params (QovEncoder precedent — written once at
   * construction). */
  setQuality(quality: number): void {
    if (!Number.isInteger(quality) || quality < 1 || quality > 99) {
      throw new Error(`setQuality: quality ${quality} outside lossy range 1-99`);
    }
    this.lossyParams = deriveLossyParams(quality);
    this.quality = quality;
  }

  finish(): Uint8Array {
    return this.main.toUint8Array();
  }

  /** Interleaves one Opus mic window as a standalone AUDIO chunk — mirrors
   * QovEncoder.encodeAudioOpus's framing byte-for-byte (audio is NOT a WASM
   * hot path; only the video chunks come from Rust). This is what makes a
   * combined (video + mic) publisher legal on the WASM path. */
  encodeAudioOpus(packet: Uint8Array, timestamp: number): void {
    const chunk = new ByteSink(packet.length + 16);
    chunk.u8(QOV_CHUNK_AUDIO);
    chunk.u8(QOV_CHUNK_AUDIO_FLAG_OPUS);
    chunk.u32(packet.length);
    chunk.u32(timestamp);
    chunk.bytes(packet);
    const bytes = chunk.toUint8Array();
    this.main.bytes(bytes);
    this.onChunk?.(bytes, QOV_CHUNK_AUDIO);
  }
}
