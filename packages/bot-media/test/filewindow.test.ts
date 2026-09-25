// Node fs-backed ByteWindow test (bot-file-playback_20260925 phase 3):
// FileByteWindow must read identically to MemoryByteWindow over the same
// bytes, including out-of-order and partial reads.
import { FileByteWindow, MemoryByteWindow } from '../src/index';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('@qord/bot-media FileByteWindow');
  const bytes = new Uint8Array(5000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botmedia-'));
  const file = path.join(dir, 'sample.bin');
  fs.writeFileSync(file, bytes);

  const mem = new MemoryByteWindow(bytes);
  const disk = new FileByteWindow(file);
  check(disk.size === mem.size, 'size matches');
  check(Buffer.from(disk.read(0, 44)).equals(Buffer.from(mem.read(0, 44))), 'header read matches');
  check(Buffer.from(disk.read(4000, 5000)).equals(Buffer.from(mem.read(4000, 5000))), 'tail read matches');
  check(Buffer.from(disk.read(123, 4567)).equals(Buffer.from(mem.read(123, 4567))), 'middle read matches');
  disk.close();
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(failures === 0 ? 'FILE WINDOW TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

process.exit(main());
