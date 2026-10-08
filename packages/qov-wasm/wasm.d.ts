// Type surface of the wasm-pack nodejs glue we consume (the generated
// pkg/qov_wasm.d.ts covers this; kept as a checked-in fallback so TS
// typechecking does not depend on the generated artifact).
export declare function build_info(): string;
export declare function fdct_block(block: Float32Array, out: Float32Array): void;
export declare function encode_plane_rle(
  plane: Uint8Array,
  w: number,
  h: number,
  quant: Uint8Array,
  scale: number,
  out: number[],
): void;
export declare function encode_plane_rle_scalar(
  plane: Uint8Array,
  w: number,
  h: number,
  quant: Uint8Array,
  scale: number,
  out: number[],
): void;
