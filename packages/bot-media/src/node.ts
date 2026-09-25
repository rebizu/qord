/** Node fs-backed ByteWindow (bot-file-playback_20260925): streams a real
 * file through WavPcmSource without loading it into memory. Sync reads —
 * the PcmSource contract is sync by design (WASM decoders buffer). */
import * as fs from 'node:fs';
import type { ByteWindow } from './window';

export class FileByteWindow implements ByteWindow {
  private readonly fd: number;
  readonly size: number;

  constructor(path: string) {
    this.fd = fs.openSync(path, 'r');
    this.size = fs.fstatSync(this.fd).size;
  }

  read(start: number, end: number): Uint8Array {
    const clampedEnd = Math.min(end, this.size);
    const length = Math.max(0, clampedEnd - start);
    const buf = new Uint8Array(length);
    if (length > 0) fs.readSync(this.fd, buf, 0, length, start);
    return buf;
  }

  close(): void {
    fs.closeSync(this.fd);
  }
}
