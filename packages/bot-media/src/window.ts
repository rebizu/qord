/** Random-access byte window: how WavPcmSource consumes files/streamed
 * input without loading everything into memory. A node fs file reader and
 * the in-memory test window both implement this. */
export interface ByteWindow {
  readonly size: number;
  /** Bytes in [start, end); both bounds clamped to size by the caller. */
  read(start: number, end: number): Uint8Array;
}

/** In-memory window — tests and small buffers. */
export class MemoryByteWindow implements ByteWindow {
  constructor(private readonly bytes: Uint8Array) {}
  get size(): number {
    return this.bytes.length;
  }
  read(start: number, end: number): Uint8Array {
    return this.bytes.subarray(start, end);
  }
}
