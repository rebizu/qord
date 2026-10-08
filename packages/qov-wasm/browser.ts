// @qord/qov-wasm browser entry — same encoder surface, wired to the
// web-target wasm-pack glue (pkg-web/, gitignored; `--target web` fetches
// the .wasm relative to the module so Vite bundles it as an asset).
// apps/web aliases '@qord/qov-wasm' here (vite.config); node consumers use
// the package main (src/index.ts). Feature detection is unchanged: the
// web glue compiles the SIMD128 module at init — failure resolves false
// and the caller falls back to the TS encoder.

import init, * as glueModule from './pkg-web/qov_wasm.js';

import { initQovWasmWith, type WasmGlue } from './src/encoder';

export {
  QovWasmEncoder,
  wasmAvailable,
  type WasmGlue,
  type PlanePFrameCoderLike,
} from './src/encoder';

/** Loads + validates the WASM module (web glue). Resolves false when
 * WebAssembly or SIMD128 is unavailable — callers fall back to the TS
 * encoder. Idempotent. */
export async function initQovWasm(): Promise<boolean> {
  return initQovWasmWith(async () => {
    await init();
    return glueModule as unknown as WasmGlue;
  });
}
