// @qord/qov-wasm public surface — the encoder VideoSender consumes, backed
// by the SIMD128 hot loops (wasm-encoder_20261008 Phase 2).
//
// Constructor/method surface mirrors QovEncoder 1:1 (drop-in for
// video-sender.ts): same argument order, same writeHeader/headerBytes/
// encodeKeyframe/encodePFrame/onChunk/finish calls. The TS encoder in
// @qord/qov stays the conformance reference and the runtime fallback.
//
// Scope (v1): YUV420 + lossy + LZ4, no motion/exp-Golomb/structured/
// refresh/alpha/audio — the configuration video-sender.ts publishes.
// Anything else throws; callers fall back to QovEncoder.

export {
  QovWasmEncoder,
  initQovWasm,
  wasmAvailable,
  type WasmGlue,
  type PlanePFrameCoderLike,
} from './encoder';
