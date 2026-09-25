"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/window.ts
var MemoryByteWindow = class {
  constructor(bytes) {
    this.bytes = bytes;
  }
  get size() {
    return this.bytes.length;
  }
  read(start, end) {
    return this.bytes.subarray(start, end);
  }
};

// src/node.ts
var fs = __toESM(require("node:fs"), 1);
var FileByteWindow = class {
  fd;
  size;
  constructor(path2) {
    this.fd = fs.openSync(path2, "r");
    this.size = fs.fstatSync(this.fd).size;
  }
  read(start, end) {
    const clampedEnd = Math.min(end, this.size);
    const length = Math.max(0, clampedEnd - start);
    const buf = new Uint8Array(length);
    if (length > 0) fs.readSync(this.fd, buf, 0, length, start);
    return buf;
  }
  close() {
    fs.closeSync(this.fd);
  }
};

// test/filewindow.test.ts
var fs2 = __toESM(require("node:fs"), 1);
var os = __toESM(require("node:os"), 1);
var path = __toESM(require("node:path"), 1);
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function main() {
  console.log("@qord/bot-media FileByteWindow");
  const bytes = new Uint8Array(5e3);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const dir = fs2.mkdtempSync(path.join(os.tmpdir(), "botmedia-"));
  const file = path.join(dir, "sample.bin");
  fs2.writeFileSync(file, bytes);
  const mem = new MemoryByteWindow(bytes);
  const disk = new FileByteWindow(file);
  check(disk.size === mem.size, "size matches");
  check(Buffer.from(disk.read(0, 44)).equals(Buffer.from(mem.read(0, 44))), "header read matches");
  check(Buffer.from(disk.read(4e3, 5e3)).equals(Buffer.from(mem.read(4e3, 5e3))), "tail read matches");
  check(Buffer.from(disk.read(123, 4567)).equals(Buffer.from(mem.read(123, 4567))), "middle read matches");
  disk.close();
  fs2.rmSync(dir, { recursive: true, force: true });
  console.log(failures === 0 ? "FILE WINDOW TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
process.exit(main());
