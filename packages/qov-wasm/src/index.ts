// @qord/qov-wasm public surface — the encoder VideoSender consumes, backed
// by the SIMD128 hot loops. Phase 1 (RED) ships the API shape only; the
// implementation lands in Phase 2 (green) of wasm-encoder_20261008.
//
// Constructor/method surface mirrors QovEncoder 1:1 (drop-in for
// video-sender.ts): same argument order, same writeHeader/headerBytes/
// encodeKeyframe/encodePFrame/onChunk/finish calls. The TS encoder in
// @qord/qov stays the conformance reference and the runtime fallback.

/** True when the WASM module is loaded AND its SIMD128 code validated —
 * the feature detect gates the whole package (never UA-sniffed). */
export function wasmAvailable(): boolean {
  return false;
}

/** Loads + validates the WASM module. Resolves false when WebAssembly or
 * SIMD128 is unavailable (old Safari) — callers fall back to the TS
 * encoder. Idempotent. */
export async function initQovWasm(): Promise<boolean> {
  return false;
}

export class QovWasmEncoder {
  // Same positional signature as QovEncoder (video-sender.ts call shape).
  constructor(
    _width: number,
    _height: number,
    _frameRateNum?: number,
    _frameRateDen?: number,
    _flags?: number,
    _colorspace?: number,
    _compressionEnabled?: boolean,
    _quality?: number,
    _customParams?: unknown,
    _audioChannels?: number,
    _audioRate?: number,
    _rangeCoding?: boolean,
    _structuredPFrames?: boolean,
  ) {
    throw new Error(
      'QovWasmEncoder: not implemented — Phase 2 (green) of wasm-encoder_20261008',
    );
  }

  writeHeader(): void {
    throw new Error('QovWasmEncoder: not implemented');
  }

  headerBytes(): Uint8Array {
    throw new Error('QovWasmEncoder: not implemented');
  }

  encodeKeyframe(_pixels: Uint8ClampedArray, _timestamp: number): void {
    throw new Error('QovWasmEncoder: not implemented');
  }

  encodePFrame(_pixels: Uint8ClampedArray, _timestamp: number): void {
    throw new Error('QovWasmEncoder: not implemented');
  }

  finish(): Uint8Array {
    throw new Error('QovWasmEncoder: not implemented');
  }

  onChunk?: (chunk: Uint8Array) => void;
}
