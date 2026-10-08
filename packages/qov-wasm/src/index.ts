// @qord/qov-wasm node main — the encoder surface plus the node glue loader
// (the generated CJS glue in pkg/, gitignored). The browser entry is
// browser.ts; the pure core is src/encoder.ts.
//
// Surface mirrors QovEncoder 1:1 (drop-in for video-sender.ts). The TS
// encoder in @qord/qov stays the conformance reference and the runtime
// fallback.

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { initQovWasmWith, type WasmGlue } from './encoder';

export {
  QovWasmEncoder,
  wasmAvailable,
  type WasmGlue,
  type PlanePFrameCoderLike,
} from './encoder';

// cjs bundle: node's module wrapper provides __filename.
declare const __filename: string;

function defaultNodeLoad(): WasmGlue | null {
  const req = createRequire(__filename);
  const dir = dirname(__filename);
  // Bundles land either at the package root (bench) or in test/ — resolve
  // the generated glue (pkg/, gitignored) from the bundle's real location.
  const candidates = dir.endsWith('test')
    ? [join(dir, '..', 'pkg', 'qov_wasm.js')]
    : [join(dir, 'pkg', 'qov_wasm.js')];
  for (const c of candidates) {
    try {
      return req(c) as WasmGlue;
    } catch {
      continue;
    }
  }
  return null;
}

/** Loads + validates the WASM module (node glue). Resolves false when
 * WebAssembly or SIMD128 is unavailable — callers fall back to the TS
 * encoder. Idempotent. */
export async function initQovWasm(): Promise<boolean> {
  return initQovWasmWith(defaultNodeLoad);
}
