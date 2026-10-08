"use strict";

// ../qov/src/qov-types.ts
var QOV_FLAG_HAS_ALPHA = 1;
var QOV_FLAG_HAS_MOTION = 2;
var QOV_FLAG_HAS_INDEX = 4;
var QOV_FLAG_EXP_GOLOB = 8;
var QOV_FLAG_INTRA_REFRESH = 16;
var QOV_FLAG_LOSSY_MODE = 32;
var QOV_FLAG_DCT_ENABLED = 64;
var QOV_FLAG_INTRA_DCT_KF = 128;
var QOV_VERSION_LOSSY = 3;
var QOV_MAX_PIXELS = 8192 * 8192;
var QOV_COLORSPACE_SRGB = 0;
var QOV_COLORSPACE_YUV420 = 16;
var QOV_COLORSPACE_YUV422 = 17;
var QOV_COLORSPACE_YUV444 = 18;
var QOV_COLORSPACE_YUVA420 = 19;
var QOV_CHUNK_SYNC = 0;
var QOV_CHUNK_KEYFRAME = 1;
var QOV_CHUNK_PFRAME = 2;
var QOV_CHUNK_AUDIO = 16;
var QOV_CHUNK_INDEX = 240;
var QOV_CHUNK_END = 255;
var QOV_CHUNK_FLAG_YUV = 1;
var QOV_CHUNK_FLAG_MOTION = 2;
var QOV_CHUNK_FLAG_STRUCTURED = 4;
var QOV_CHUNK_FLAG_COMPRESSED = 16;
var QOV_CHUNK_FLAG_DCT_BLOCKS = 32;
var QOV_CHUNK_FLAG_EXP_GOLOB = 64;
var QOV_CHUNK_FLAG_REFRESH_BAND = 128;
var QOV_CHUNK_FLAG_RANGE = 8;
var QOV_CHUNK_AUDIO_FLAG_OPUS = 1;
var QOV_INTRA_REFRESH_BANDS = 12;
var QOV_OP_DCT_Y = 80;
var QOV_OP_DCT_UV = 81;
var QOV_OP_DCT_SKIP = 82;
function deriveLossyParams(quality) {
  quality = Math.max(0, Math.min(100, quality));
  const yQuant = Math.max(1, Math.min(64, 1 + Math.floor((100 - quality) / 8)));
  const uvQuant = Math.max(1, Math.min(64, 2 + Math.floor((100 - quality) / 4)));
  const temporalThresh = Math.max(0, Math.min(32, Math.floor((100 - quality) / 12)));
  const dctQp = Math.max(0, Math.min(51, 51 - Math.floor(quality * 51 / 100)));
  return { yQuant, uvQuant, temporalThresh, dctQp };
}
function chromaPlaneDims(colorspace, width, height) {
  if (colorspace === QOV_COLORSPACE_YUV444) {
    return { w: width, h: height };
  }
  if (colorspace === QOV_COLORSPACE_YUV422) {
    return { w: Math.ceil(width / 2), h: height };
  }
  return { w: Math.ceil(width / 2), h: Math.ceil(height / 2) };
}

// ../qov/src/lz4.ts
function lz4Compress(input) {
  const inputSize = input.length;
  if (inputSize === 0) {
    return new Uint8Array(0);
  }
  const maxOutputSize = inputSize + Math.ceil(inputSize / 255) + 16;
  const output = new Uint8Array(maxOutputSize);
  let outPos = 0;
  const HASH_SIZE = 1 << 16;
  const hashTable = new Int32Array(HASH_SIZE);
  hashTable.fill(-1);
  const MIN_MATCH = 4;
  const LAST_LITERALS = 5;
  let anchor = 0;
  let pos = 0;
  while (pos < inputSize - LAST_LITERALS) {
    const h = hash4(input, pos);
    const ref = hashTable[h];
    hashTable[h] = pos;
    if (ref >= 0 && pos - ref < 65535 && match4(input, pos, ref)) {
      const literalLen = pos - anchor;
      let matchLen = 4;
      while (pos + matchLen < inputSize - LAST_LITERALS && input[ref + matchLen] === input[pos + matchLen]) {
        matchLen++;
      }
      const tokenPos = outPos++;
      let token = 0;
      if (literalLen >= 15) {
        token = 15 << 4;
        let remaining = literalLen - 15;
        while (remaining >= 255) {
          output[outPos++] = 255;
          remaining -= 255;
        }
        output[outPos++] = remaining;
      } else {
        token = literalLen << 4;
      }
      for (let i = 0; i < literalLen; i++) {
        output[outPos++] = input[anchor + i];
      }
      const offset = pos - ref;
      output[outPos++] = offset & 255;
      output[outPos++] = offset >> 8 & 255;
      const matchLenMinus4 = matchLen - MIN_MATCH;
      if (matchLenMinus4 >= 15) {
        token |= 15;
        let remaining = matchLenMinus4 - 15;
        while (remaining >= 255) {
          output[outPos++] = 255;
          remaining -= 255;
        }
        output[outPos++] = remaining;
      } else {
        token |= matchLenMinus4;
      }
      output[tokenPos] = token;
      pos += matchLen;
      anchor = pos;
      if (pos < inputSize - LAST_LITERALS) {
        hashTable[hash4(input, pos - 2)] = pos - 2;
      }
    } else {
      pos++;
    }
  }
  const lastLiterals = inputSize - anchor;
  if (lastLiterals > 0) {
    if (lastLiterals >= 15) {
      output[outPos++] = 15 << 4;
      let remaining = lastLiterals - 15;
      while (remaining >= 255) {
        output[outPos++] = 255;
        remaining -= 255;
      }
      output[outPos++] = remaining;
    } else {
      output[outPos++] = lastLiterals << 4;
    }
    for (let i = 0; i < lastLiterals; i++) {
      output[outPos++] = input[anchor + i];
    }
  }
  if (outPos >= inputSize * 0.8) {
    return null;
  }
  return output.subarray(0, outPos);
}
function hash4(data, pos) {
  const v = (data[pos] | data[pos + 1] << 8 | data[pos + 2] << 16 | data[pos + 3] << 24) >>> 0;
  return v * 2654435769 >>> 16 & 65535;
}
function match4(data, pos1, pos2) {
  return data[pos1] === data[pos2] && data[pos1 + 1] === data[pos2 + 1] && data[pos1 + 2] === data[pos2 + 2] && data[pos1 + 3] === data[pos2 + 3];
}

// ../qov/src/range-coder.ts
var RC_TOP = 1 << 24;
var RC_STEP = 32;
var RC_LIMIT = 1 << 16;
var RcModel = class {
  freq = new Uint32Array(256).fill(1);
  cum = new Uint32Array(257);
  total = 256;
  constructor() {
    for (let i = 0; i <= 256; i++) this.cum[i] = i;
  }
  update(s) {
    this.freq[s] += RC_STEP;
    this.total += RC_STEP;
    if (this.total > RC_LIMIT) {
      this.total = 0;
      for (let i = 0; i < 256; i++) {
        this.freq[i] = this.freq[i] + 1 >>> 1;
        this.total += this.freq[i];
      }
    }
    this.cum[0] = 0;
    for (let i = 0; i < 256; i++) this.cum[i + 1] = this.cum[i] + this.freq[i];
  }
};
function rangeEncode(input) {
  const model = new RcModel();
  const out = [];
  let low = 0;
  let range = 4294967295;
  let cache = 0;
  let cacheSize = 1;
  const shiftLow = () => {
    if (low % 4294967296 < 4278190080 || low >= 4294967296) {
      const carry = Math.floor(low / 4294967296);
      let temp = cache;
      do {
        out.push(temp + carry & 255);
        temp = 255;
      } while (--cacheSize !== 0);
      cache = Math.floor(low / 16777216) & 255;
    }
    cacheSize++;
    low = low % 4294967296 * 256 % 4294967296;
  };
  for (let i = 0; i < input.length; i++) {
    const s = input[i];
    range = Math.floor(range / model.total);
    low += model.cum[s] * range;
    range = range * model.freq[s];
    while (range < RC_TOP) {
      shiftLow();
      range = range * 256;
    }
    model.update(s);
  }
  for (let i = 0; i < 5; i++) shiftLow();
  return Uint8Array.from(out);
}

// ../qov/src/color-utils.ts
var KR = 0.299;
var KG = 0.587;
var KB = 0.114;
function rgbToYuv(r, g, b) {
  const y = Math.round(KR * r + KG * g + KB * b);
  const u = Math.round(-0.169 * r - 0.331 * g + 0.5 * b + 128);
  const v = Math.round(0.5 * r - 0.419 * g - 0.081 * b + 128);
  return {
    y: Math.max(0, Math.min(255, y)),
    u: Math.max(0, Math.min(255, u)),
    v: Math.max(0, Math.min(255, v))
  };
}
function rgbaToYuv420Planes(pixels, width, height, hasAlpha) {
  const yPlane = new Uint8Array(width * height);
  const uvWidth = Math.ceil(width / 2);
  const uvHeight = Math.ceil(height / 2);
  const uPlane = new Uint8Array(uvWidth * uvHeight);
  const vPlane = new Uint8Array(uvWidth * uvHeight);
  const aPlane = hasAlpha ? new Uint8Array(width * height) : void 0;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const idx = (py * width + px) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];
      const yuv = rgbToYuv(r, g, b);
      yPlane[py * width + px] = yuv.y;
      if (aPlane) {
        aPlane[py * width + px] = a;
      }
    }
  }
  for (let py = 0; py < uvHeight; py++) {
    for (let px = 0; px < uvWidth; px++) {
      let uSum = 0;
      let vSum = 0;
      let weightSum = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const srcX = px * 2 + dx;
          const srcY = py * 2 + dy;
          if (srcX < width && srcY < height) {
            const idx = (srcY * width + srcX) * 4;
            const r = pixels[idx];
            const g = pixels[idx + 1];
            const b = pixels[idx + 2];
            const yuv = rgbToYuv(r, g, b);
            const weight = yuv.y + 16;
            uSum += yuv.u * weight;
            vSum += yuv.v * weight;
            weightSum += weight;
          }
        }
      }
      const uvIdx = py * uvWidth + px;
      if (weightSum > 0) {
        uPlane[uvIdx] = Math.round(uSum / weightSum);
        vPlane[uvIdx] = Math.round(vSum / weightSum);
      } else {
        uPlane[uvIdx] = 128;
        vPlane[uvIdx] = 128;
      }
    }
  }
  return { yPlane, uPlane, vPlane, aPlane };
}
function rgbaToYuv422Planes(pixels, width, height, hasAlpha) {
  const yPlane = new Uint8Array(width * height);
  const uvWidth = Math.ceil(width / 2);
  const uPlane = new Uint8Array(uvWidth * height);
  const vPlane = new Uint8Array(uvWidth * height);
  const aPlane = hasAlpha ? new Uint8Array(width * height) : void 0;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const idx = (py * width + px) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];
      const yuv = rgbToYuv(r, g, b);
      yPlane[py * width + px] = yuv.y;
      if (aPlane) {
        aPlane[py * width + px] = a;
      }
    }
    for (let px = 0; px < uvWidth; px++) {
      let uSum = 0;
      let vSum = 0;
      let weightSum = 0;
      for (let dx = 0; dx < 2; dx++) {
        const srcX = px * 2 + dx;
        if (srcX < width) {
          const idx = (py * width + srcX) * 4;
          const r = pixels[idx];
          const g = pixels[idx + 1];
          const b = pixels[idx + 2];
          const yuv = rgbToYuv(r, g, b);
          const weight = yuv.y + 16;
          uSum += yuv.u * weight;
          vSum += yuv.v * weight;
          weightSum += weight;
        }
      }
      const uvIdx = py * uvWidth + px;
      if (weightSum > 0) {
        uPlane[uvIdx] = Math.round(uSum / weightSum);
        vPlane[uvIdx] = Math.round(vSum / weightSum);
      } else {
        uPlane[uvIdx] = 128;
        vPlane[uvIdx] = 128;
      }
    }
  }
  return { yPlane, uPlane, vPlane, aPlane };
}
function rgbaToYuv444Planes(pixels, width, height, hasAlpha) {
  const size = width * height;
  const yPlane = new Uint8Array(size);
  const uPlane = new Uint8Array(size);
  const vPlane = new Uint8Array(size);
  const aPlane = hasAlpha ? new Uint8Array(size) : void 0;
  for (let i = 0; i < size; i++) {
    const idx = i * 4;
    const r = pixels[idx];
    const g = pixels[idx + 1];
    const b = pixels[idx + 2];
    const a = pixels[idx + 3];
    const yuv = rgbToYuv(r, g, b);
    yPlane[i] = yuv.y;
    uPlane[i] = yuv.u;
    vPlane[i] = yuv.v;
    if (aPlane) {
      aPlane[i] = a;
    }
  }
  return { yPlane, uPlane, vPlane, aPlane };
}

// ../qov/src/dct.ts
var PI = Math.PI;
var ZIGZAG = [
  0,
  1,
  5,
  6,
  14,
  15,
  27,
  28,
  2,
  4,
  7,
  13,
  16,
  26,
  29,
  42,
  3,
  8,
  12,
  17,
  25,
  30,
  41,
  43,
  9,
  11,
  18,
  24,
  31,
  40,
  44,
  53,
  10,
  19,
  23,
  32,
  39,
  45,
  52,
  54,
  20,
  22,
  33,
  38,
  46,
  51,
  55,
  60,
  21,
  34,
  37,
  47,
  50,
  56,
  59,
  61,
  35,
  36,
  48,
  49,
  57,
  58,
  62,
  63
];
var DEFAULT_QUANT_LUMA = [
  16,
  11,
  10,
  16,
  24,
  40,
  51,
  61,
  12,
  12,
  14,
  19,
  26,
  58,
  60,
  55,
  14,
  13,
  16,
  24,
  40,
  57,
  69,
  56,
  14,
  17,
  22,
  29,
  51,
  87,
  80,
  62,
  18,
  22,
  37,
  56,
  68,
  109,
  103,
  77,
  24,
  35,
  55,
  64,
  81,
  104,
  113,
  92,
  49,
  64,
  78,
  87,
  103,
  121,
  120,
  101,
  72,
  92,
  95,
  98,
  112,
  100,
  103,
  99
];
var DEFAULT_QUANT_CHROMA = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99,
  99
];
var COS_TABLE = [];
for (let i = 0; i < 8; i++) {
  COS_TABLE[i] = [];
  for (let j = 0; j < 8; j++) {
    COS_TABLE[i][j] = Math.cos((2 * i + 1) * j * PI / 16);
  }
}
var C0 = 1 / Math.sqrt(2);
function forwardDCT(block, out) {
  for (let v = 0; v < 8; v++) {
    const Cv = v === 0 ? C0 : 1;
    for (let u = 0; u < 8; u++) {
      const Cu = u === 0 ? C0 : 1;
      let sum = 0;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          sum += block[y * 8 + x] * COS_TABLE[x][u] * COS_TABLE[y][v];
        }
      }
      out[v * 8 + u] = 0.25 * Cu * Cv * sum;
    }
  }
}
function inverseDCTRaw(coeffs, out) {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) {
        const Cv = v === 0 ? C0 : 1;
        for (let u = 0; u < 8; u++) {
          const Cu = u === 0 ? C0 : 1;
          sum += Cu * Cv * coeffs[v * 8 + u] * COS_TABLE[x][u] * COS_TABLE[y][v];
        }
      }
      out[y * 8 + x] = 0.25 * sum;
    }
  }
}

// ../qov/src/exp-golomb.ts
var BitWriter = class {
  bytes = [];
  acc = 0;
  nbits = 0;
  bit(b) {
    this.acc = (this.acc << 1 | b) & 255;
    if (++this.nbits === 8) {
      this.bytes.push(this.acc);
      this.acc = 0;
      this.nbits = 0;
    }
  }
  put(v, n) {
    for (let i = n - 1; i >= 0; i--) this.bit(v >>> i & 1);
  }
  ue(v) {
    const x = v + 1;
    let n = 0;
    while (Math.floor(x / 2 ** (n + 1)) !== 0) n++;
    for (let i = 0; i < n; i++) this.bit(0);
    this.put(x, n + 1);
  }
  se(v) {
    this.ue(v <= 0 ? -2 * v : 2 * v - 1);
  }
  flush() {
    while (this.nbits !== 0) this.bit(0);
    return this.bytes;
  }
};

// ../qov/src/dct-decode.ts
function intraPred(plane, w, h, x0, y0) {
  let lsum = 0, tsum = 0;
  let lcount = 0, tcount = 0;
  if (x0 > 0) {
    for (let yy = 0; yy < 8 && y0 + yy < h; yy++) {
      lsum += plane[(y0 + yy) * w + x0 - 1];
      lcount++;
    }
  }
  if (y0 > 0) {
    for (let xx = 0; xx < 8 && x0 + xx < w; xx++) {
      tsum += plane[(y0 - 1) * w + x0 + xx];
      tcount++;
    }
  }
  if (lcount && tcount) {
    const lm = Math.floor((2 * lsum + lcount) / (2 * lcount));
    const tm = Math.floor((2 * tsum + tcount) / (2 * tcount));
    return lm + tm + 1 >> 1;
  }
  if (lcount) return Math.floor((2 * lsum + lcount) / (2 * lcount));
  if (tcount) return Math.floor((2 * tsum + tcount) / (2 * tcount));
  return 128;
}

// ../qov/src/motion.ts
var BLOCK_SIZE = 16;
var MAX_VECTOR = 127;
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
function chromaMotionParams(colorspace) {
  if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) return { sx: 2, sy: 2, shx: 1, shy: 1 };
  if (colorspace === QOV_COLORSPACE_YUV422) return { sx: 2, sy: 1, shx: 1, shy: 0 };
  return { sx: 1, sy: 1, shx: 0, shy: 0 };
}
function sadAt(curr, prev, w, h, bx, by, bw, bh, dx, dy) {
  const pts = [[0, 0], [bw - 1, 0], [0, bh - 1], [bw - 1, bh - 1], [bw >> 1, bh >> 1]];
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const px = clamp(bx + pts[i][0], 0, w - 1);
    const py = clamp(by + pts[i][1], 0, h - 1);
    const sx = clamp(bx + pts[i][0] + dx, 0, w - 1);
    const sy = clamp(by + pts[i][1] + dy, 0, h - 1);
    sum += Math.abs(curr[py * w + px] - prev[sy * w + sx]);
  }
  return sum;
}
function blockHash(plane, w, bx, by, bw, bh) {
  const pts = [[0, 0], [bw - 1, 0], [0, bh - 1], [bw - 1, bh - 1], [bw >> 1, bh >> 1]];
  let key = 0;
  for (let i = 0; i < pts.length; i++) {
    key = key * 31 + plane[(by + pts[i][1]) * w + (bx + pts[i][0])] | 0;
  }
  return key;
}
function sadFullAt(curr, prev, w, h, bx, by, bw, bh, u, v) {
  const fx = u >> 1, fy = v >> 1;
  const hx = u & 1, hy = v & 1;
  let sum = 0;
  for (let y = 0; y < bh; y++) {
    const baseY = by + y + fy;
    const sy0 = clamp(baseY, 0, h - 1);
    const sy1 = clamp(baseY + 1, 0, h - 1);
    for (let x = 0; x < bw; x++) {
      const baseX = bx + x + fx;
      const sx0 = clamp(baseX, 0, w - 1);
      const sx1 = clamp(baseX + 1, 0, w - 1);
      const a = prev[sy0 * w + sx0];
      let s;
      if (hx === 0 && hy === 0) {
        s = a;
      } else if (hx === 0) {
        s = a + prev[sy1 * w + sx0] + 1 >> 1;
      } else if (hy === 0) {
        s = a + prev[sy0 * w + sx1] + 1 >> 1;
      } else {
        s = a + prev[sy0 * w + sx1] + prev[sy1 * w + sx0] + prev[sy1 * w + sx1] + 2 >> 2;
      }
      const d = curr[(by + y) * w + (bx + x)] - s;
      sum += d < 0 ? -d : d;
    }
  }
  return sum;
}
function estimateMotion(curr, prev, w, h, opts) {
  const gridW = Math.ceil(w / BLOCK_SIZE);
  const gridH = Math.ceil(h / BLOCK_SIZE);
  const vx = new Int8Array(gridW * gridH);
  const vy = new Int8Array(gridW * gridH);
  const table = /* @__PURE__ */ new Map();
  for (let gbY = 0; gbY < gridH; gbY++) {
    for (let gbX = 0; gbX < gridW; gbX++) {
      const bw = Math.min(BLOCK_SIZE, w - gbX * BLOCK_SIZE);
      const bh = Math.min(BLOCK_SIZE, h - gbY * BLOCK_SIZE);
      const key = blockHash(prev, w, gbX * BLOCK_SIZE, gbY * BLOCK_SIZE, bw, bh);
      const list = table.get(key);
      if (list) list.push(gbY * gridW + gbX);
      else table.set(key, [gbY * gridW + gbX]);
    }
  }
  let moved = 0;
  for (let gbY = 0; gbY < gridH; gbY++) {
    for (let gbX = 0; gbX < gridW; gbX++) {
      const bx = gbX * BLOCK_SIZE, by = gbY * BLOCK_SIZE;
      const bw = Math.min(BLOCK_SIZE, w - bx);
      const bh = Math.min(BLOCK_SIZE, h - by);
      const sad0 = sadAt(curr, prev, w, h, bx, by, bw, bh, 0, 0);
      if (sad0 <= opts.sadSkipThreshold) continue;
      let bestVx = 0, bestVy = 0, bestSad = sad0;
      const key = blockHash(curr, w, bx, by, bw, bh);
      const candidates = table.get(key);
      if (candidates) {
        for (const cand of candidates) {
          const cx = cand % gridW, cy = Math.floor(cand / gridW);
          const dx = cx * BLOCK_SIZE - bx, dy = cy * BLOCK_SIZE - by;
          if (Math.abs(dx) > MAX_VECTOR || Math.abs(dy) > MAX_VECTOR) continue;
          const s = sadAt(curr, prev, w, h, bx, by, bw, bh, dx, dy);
          if (s < bestSad) {
            bestSad = s;
            bestVx = dx;
            bestVy = dy;
          }
        }
      }
      if (opts.useDiamond && bestSad > opts.sadSkipThreshold) {
        const baseX = bestVx, baseY = bestVy;
        for (let r = 4; r >= 2; r -= 2) {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > r) continue;
              const nvx = baseX + dx, nvy = baseY + dy;
              if (nvx === bestVx && nvy === bestVy) continue;
              if (Math.abs(nvx) > MAX_VECTOR || Math.abs(nvy) > MAX_VECTOR) continue;
              const s = sadAt(curr, prev, w, h, bx, by, bw, bh, nvx, nvy);
              if (s < bestSad) {
                bestSad = s;
                bestVx = nvx;
                bestVy = nvy;
              }
            }
          }
        }
      }
      if (opts.halfPel) {
        const cu = clamp(bestVx * 2, -127, 127);
        const cv = clamp(bestVy * 2, -127, 127);
        let bestU = cu, bestV = cv;
        let bestFull = sadFullAt(curr, prev, w, h, bx, by, bw, bh, cu, cv);
        const s00 = sadFullAt(curr, prev, w, h, bx, by, bw, bh, 0, 0);
        if (s00 < bestFull) {
          bestFull = s00;
          bestU = 0;
          bestV = 0;
        }
        for (let hv = -1; hv <= 1; hv++) {
          for (let hu = -1; hu <= 1; hu++) {
            if (hu === 0 && hv === 0) continue;
            const u = cu + hu, v = cv + hv;
            if (u < -127 || u > 127 || v < -127 || v > 127) continue;
            const s = sadFullAt(curr, prev, w, h, bx, by, bw, bh, u, v);
            if (s < bestFull) {
              bestFull = s;
              bestU = u;
              bestV = v;
            }
          }
        }
        bestVx = bestU;
        bestVy = bestV;
      }
      if (bestVx !== 0 || bestVy !== 0) {
        vx[gbY * gridW + gbX] = bestVx;
        vy[gbY * gridW + gbX] = bestVy;
        moved++;
      }
    }
  }
  if (moved < opts.minMovedBlocks) return null;
  return { blockSize: BLOCK_SIZE, gridW, gridH, vx, vy, halfPel: opts.halfPel };
}
function writeMvBlock(mv, writeU8, writeU16) {
  const id = mv.blockSize === 8 ? 0 : mv.blockSize === 32 ? 2 : mv.halfPel ? 3 : 1;
  writeU8(id);
  let last = 0;
  for (let i = 0; i < mv.vx.length; i++) {
    if (mv.vx[i] !== 0 || mv.vy[i] !== 0) last = i;
  }
  const count = last + 1;
  writeU16(count);
  for (let i = 0; i < count; i++) {
    writeU8(mv.vx[i] & 255);
    writeU8(mv.vy[i] & 255);
  }
}
function halfPelSample(prev, w, h, sx, sy, hx, hy) {
  const sx0 = clamp(sx, 0, w - 1), sx1 = clamp(sx + 1, 0, w - 1);
  const sy0 = clamp(sy, 0, h - 1), sy1 = clamp(sy + 1, 0, h - 1);
  const a = prev[sy0 * w + sx0];
  if (hx === 0 && hy === 0) return a;
  if (hx === 0) return a + prev[sy1 * w + sx0] + 1 >> 1;
  if (hy === 0) return a + prev[sy0 * w + sx1] + 1 >> 1;
  return a + prev[sy0 * w + sx1] + prev[sy1 * w + sx0] + prev[sy1 * w + sx1] + 2 >> 2;
}
function compensatePlane(prev, w, h, mv, out, sampleScaleX, sampleScaleY, shiftX, shiftY) {
  const B = mv.blockSize;
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  const luma = shiftX === 0 && shiftY === 0;
  for (let gbY = 0; gbY < gh; gbY++) {
    for (let gbX = 0; gbX < gw; gbX++) {
      const lumX = Math.min(mv.gridW - 1, Math.floor(gbX * B * sampleScaleX / mv.blockSize));
      const lumY = Math.min(mv.gridH - 1, Math.floor(gbY * B * sampleScaleY / mv.blockSize));
      const li = lumY * mv.gridW + lumX;
      const u = mv.vx[li], v = mv.vy[li];
      const hx = luma && mv.halfPel ? u & 1 : 0;
      const hy = luma && mv.halfPel ? v & 1 : 0;
      const vx = mv.halfPel ? u >> shiftX + 1 : u >> shiftX;
      const vy = mv.halfPel ? v >> shiftY + 1 : v >> shiftY;
      const bw = Math.min(B, w - gbX * B), bh = Math.min(B, h - gbY * B);
      const half = hx !== 0 || hy !== 0;
      for (let y = 0; y < bh; y++) {
        const oRow = (gbY * B + y) * w + gbX * B;
        if (!half) {
          const sy = clamp(gbY * B + y + vy, 0, h - 1);
          const sRow = sy * w;
          for (let x = 0; x < bw; x++) {
            const sx = clamp(gbX * B + x + vx, 0, w - 1);
            out[oRow + x] = prev[sRow + sx];
          }
        } else {
          for (let x = 0; x < bw; x++) {
            out[oRow + x] = halfPelSample(prev, w, h, gbX * B + x + vx, gbY * B + y + vy, hx, hy);
          }
        }
      }
    }
  }
}
function compensateFrame(prev, w, h, mv, out) {
  const B = mv.blockSize;
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  for (let gbY = 0; gbY < gh; gbY++) {
    for (let gbX = 0; gbX < gw; gbX++) {
      const li = gbY * mv.gridW + gbX;
      const u = mv.vx[li], v = mv.vy[li];
      const hx = mv.halfPel ? u & 1 : 0, hy = mv.halfPel ? v & 1 : 0;
      const vx = mv.halfPel ? u >> 1 : u;
      const vy = mv.halfPel ? v >> 1 : v;
      const bw = Math.min(B, w - gbX * B), bh = Math.min(B, h - gbY * B);
      const half = hx !== 0 || hy !== 0;
      for (let y = 0; y < bh; y++) {
        const oRow = ((gbY * B + y) * w + gbX * B) * 4;
        for (let x = 0; x < bw; x++) {
          const o = oRow + x * 4;
          if (!half) {
            const sy = clamp(gbY * B + y + vy, 0, h - 1);
            const sx = clamp(gbX * B + x + vx, 0, w - 1);
            const s = sy * w * 4 + sx * 4;
            out[o] = prev[s];
            out[o + 1] = prev[s + 1];
            out[o + 2] = prev[s + 2];
            out[o + 3] = prev[s + 3];
          } else {
            for (let ch = 0; ch < 4; ch++) {
              const sx0 = clamp(gbX * B + x + vx, 0, w - 1), sx1 = clamp(gbX * B + x + vx + 1, 0, w - 1);
              const sy0 = clamp(gbY * B + y + vy, 0, h - 1), sy1 = clamp(gbY * B + y + vy + 1, 0, h - 1);
              const a = prev[(sy0 * w + sx0) * 4 + ch];
              const b = prev[(sy0 * w + sx1) * 4 + ch];
              const c = prev[(sy1 * w + sx0) * 4 + ch];
              const d = prev[(sy1 * w + sx1) * 4 + ch];
              out[o + ch] = hx === 0 ? a + c + 1 >> 1 : hy === 0 ? a + b + 1 >> 1 : a + b + c + d + 2 >> 2;
            }
          }
        }
      }
    }
  }
}

// ../qov/src/qoa.ts
var QOA_SLICE_LEN = 20;
var QOA_SLICES_PER_FRAME = 256;
var QOA_FRAME_LEN = QOA_SLICES_PER_FRAME * QOA_SLICE_LEN;
function createLms() {
  return {
    history: new Int16Array(4),
    weights: new Int16Array(4)
  };
}
var QoaEncoder = class {
  constructor(channels, samplerate) {
    this.channels = channels;
    this.samplerate = samplerate;
    this.lms = [];
    for (let c = 0; c < channels; c++) {
      this.lms.push(createLms());
    }
    for (let c = 0; c < channels; c++) {
      this.lms[c].weights[0] = 0;
      this.lms[c].weights[1] = 0;
      this.lms[c].weights[2] = -(1 << 13);
      this.lms[c].weights[3] = 1 << 14;
    }
  }
  lms;
  encodeFrame(samples) {
    const channels = this.channels;
    const samplesCount = samples.length / channels;
    const frameSamples = samplesCount;
    const slicesPerChannel = Math.ceil(samplesCount / QOA_SLICE_LEN);
    const frameSize = 8 + channels * 16 + slicesPerChannel * 8 * channels;
    const buffer = new Uint8Array(frameSize);
    const view = new DataView(buffer.buffer);
    let p = 0;
    view.setUint8(p++, channels);
    view.setUint8(p++, this.samplerate >> 16 & 255);
    view.setUint16(p, this.samplerate & 65535);
    p += 2;
    view.setUint16(p, frameSamples);
    p += 2;
    view.setUint16(p, frameSize);
    p += 2;
    for (let c = 0; c < channels; c++) {
      const lms = this.lms[c];
      for (let i = 0; i < 4; i++) {
        view.setInt16(p, lms.history[i]);
        p += 2;
      }
      for (let i = 0; i < 4; i++) {
        view.setInt16(p, lms.weights[i]);
        p += 2;
      }
    }
    for (let sampleIdx = 0; sampleIdx < samplesCount; sampleIdx += QOA_SLICE_LEN) {
      for (let c = 0; c < channels; c++) {
        const sliceStart = sampleIdx;
        const sliceLen = Math.min(QOA_SLICE_LEN, samplesCount - sliceStart);
        let bestError = -1n;
        let bestSlice = 0n;
        let bestLmsHistory = new Int16Array(4);
        let bestLmsWeights = new Int16Array(4);
        const lms = this.lms[c];
        for (let sf = 0; sf < 16; sf++) {
          const history = new Int16Array(lms.history);
          const weights = new Int16Array(lms.weights);
          let currentError = 0n;
          let currentSlice = BigInt(sf) << 60n;
          for (let i = 0; i < sliceLen; i++) {
            const sIdx = (sliceStart + i) * channels + c;
            const sample = Math.max(-32768, Math.min(32767, Math.round(samples[sIdx] * 32768)));
            let prediction = 0;
            for (let k = 0; k < 4; k++) prediction += weights[k] * history[k];
            prediction >>= 13;
            const residual = sample - prediction;
            let bestDiff = 2147483647;
            let bestQ = 0;
            const table = QOA_DEQUANT_TAB[sf];
            for (let q = 0; q < 8; q++) {
              const deq = table[q];
              const diff = Math.abs(residual - deq);
              if (diff < bestDiff) {
                bestDiff = diff;
                bestQ = q;
              }
            }
            const quantized = bestQ;
            const dequantized = table[bestQ];
            const reconstructed = Math.max(-32768, Math.min(32767, prediction + dequantized));
            const err = sample - reconstructed;
            currentError += BigInt(err * err);
            currentSlice |= BigInt(quantized) << BigInt((19 - i) * 3);
            const delta = dequantized >> 4;
            for (let k = 0; k < 4; k++) {
              weights[k] += history[k] < 0 ? -delta : delta;
            }
            history[0] = history[1];
            history[1] = history[2];
            history[2] = history[3];
            history[3] = reconstructed;
          }
          if (bestError === -1n || currentError < bestError) {
            bestError = currentError;
            bestSlice = currentSlice;
            bestLmsHistory = bestLmsHistory.length === 0 ? new Int16Array(4) : bestLmsHistory;
            bestLmsHistory = new Int16Array(history);
            bestLmsWeights = new Int16Array(weights);
          }
        }
        this.lms[c].history = bestLmsHistory;
        this.lms[c].weights = bestLmsWeights;
        view.setBigUint64(p, bestSlice);
        p += 8;
      }
    }
    return buffer;
  }
};
var QOA_DEQUANT_TAB = [
  [1, -1, 3, -3, 5, -5, 7, -7],
  [5, -5, 18, -18, 32, -32, 49, -49],
  [16, -16, 53, -53, 95, -95, 147, -147],
  [34, -34, 113, -113, 203, -203, 315, -315],
  [63, -63, 210, -210, 378, -378, 588, -588],
  [104, -104, 345, -345, 621, -621, 966, -966],
  [158, -158, 528, -528, 950, -950, 1477, -1477],
  [228, -228, 760, -760, 1368, -1368, 2128, -2128],
  [316, -316, 1053, -1053, 1895, -1895, 2947, -2947],
  [422, -422, 1405, -1405, 2529, -2529, 3934, -3934],
  [548, -548, 1828, -1828, 3290, -3290, 5117, -5117],
  [696, -696, 2320, -2320, 4176, -4176, 6496, -6496],
  [868, -868, 2893, -2893, 5207, -5207, 8099, -8099],
  [1064, -1064, 3548, -3548, 6386, -6386, 9933, -9933],
  [1286, -1286, 4288, -4288, 7718, -7718, 12005, -12005],
  [1536, -1536, 5120, -5120, 9216, -9216, 14336, -14336]
];

// ../qov/src/qov-encoder.ts
var GrowableBuffer = class {
  chunks = [];
  currentChunk;
  currentPos = 0;
  totalSize = 0;
  chunkSize;
  constructor(initialChunkSize = 1024 * 1024) {
    this.chunkSize = initialChunkSize;
    this.currentChunk = new Uint8Array(this.chunkSize);
  }
  writeByte(v) {
    if (this.currentPos >= this.currentChunk.length) {
      this.chunks.push(this.currentChunk);
      this.currentChunk = new Uint8Array(this.chunkSize);
      this.currentPos = 0;
    }
    this.currentChunk[this.currentPos++] = v & 255;
    this.totalSize++;
  }
  writeU16(v) {
    this.writeByte(v >> 8 & 255);
    this.writeByte(v & 255);
  }
  writeU32(v) {
    this.writeByte(v >> 24 & 255);
    this.writeByte(v >> 16 & 255);
    this.writeByte(v >> 8 & 255);
    this.writeByte(v & 255);
  }
  getSize() {
    return this.totalSize;
  }
  // Set byte at position (for patching header)
  setByte(pos, v) {
    let offset = 0;
    for (const chunk of this.chunks) {
      if (pos < offset + chunk.length) {
        chunk[pos - offset] = v & 255;
        return;
      }
      offset += chunk.length;
    }
    if (pos < this.totalSize) {
      this.currentChunk[pos - offset] = v & 255;
    }
  }
  toUint8Array() {
    const result = new Uint8Array(this.totalSize);
    let offset = 0;
    for (const chunk of this.chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    result.set(this.currentChunk.subarray(0, this.currentPos), offset);
    return result;
  }
  // Bytes from pos to the end, copied in O(tail) not O(buffer) (streaming hook)
  sliceFrom(pos) {
    const out = new Uint8Array(this.totalSize - pos);
    let outPos = 0;
    let offset = 0;
    const scan = (buf, len) => {
      const start = Math.max(pos, offset);
      const end = offset + len;
      if (end > start) {
        out.set(buf.subarray(start - offset, end - offset), outPos);
        outPos += end - start;
      }
      offset = end;
    };
    for (const chunk of this.chunks) scan(chunk, chunk.length);
    scan(this.currentChunk, this.currentPos);
    return out;
  }
  // First `len` bytes, copied in O(len) no matter how much the buffer holds
  copyHead(len) {
    const out = new Uint8Array(Math.min(len, this.totalSize));
    let filled = 0;
    const scan = (buf, avail) => {
      if (filled >= out.length) return;
      const take = Math.min(out.length - filled, avail);
      out.set(buf.subarray(0, take), filled);
      filled += take;
    };
    for (const chunk of this.chunks) scan(chunk, chunk.length);
    if (filled < out.length) scan(this.currentChunk, this.currentPos);
    return out;
  }
};
var QovEncoder = class {
  header;
  buffer;
  compressionEnabled;
  // Temporary buffer for frame encoding before compression
  frameBuffer = null;
  // RGB mode state
  rgbIndex = new Array(64);
  prevPixel = { r: 0, g: 0, b: 0, a: 255 };
  // Reference frames
  prevFrame = null;
  prevYPlane = null;
  prevUPlane = null;
  prevVPlane = null;
  prevAPlane = null;
  keyframes = [];
  frameCount = 0;
  isYuvMode = false;
  hasAlpha = false;
  // Lossy mode parameters
  lossyMode = false;
  quality = 0;
  /** header dctQp: the per-block qp_delta is written relative to this */
  dctQpBase = 0;
  lossyParams = null;
  motionEnabled = false;
  intraDctKeyframes = false;
  intraRefresh = false;
  expGolomb = false;
  structuredPFrames = false;
  qoaEncoder = null;
  constructor(width, height, frameRateNum = 30, frameRateDen = 1, flags = QOV_FLAG_HAS_INDEX, colorspace = QOV_COLORSPACE_SRGB, compressionEnabled = true, quality, customParams, audioChannels = 0, audioRate = 0, rangeCoding = false, structuredPFrames = false) {
    this.rangeCoding = rangeCoding;
    this.structuredPFrames = structuredPFrames;
    this.lossyMode = quality !== void 0 && quality < 100 || customParams !== void 0;
    this.quality = quality ?? 0;
    this.lossyParams = customParams ?? deriveLossyParams(this.quality);
    this.dctQpBase = this.lossyParams.dctQp;
    if (this.lossyMode) {
      flags |= QOV_FLAG_LOSSY_MODE;
      flags |= QOV_FLAG_DCT_ENABLED;
    } else {
      flags &= ~QOV_FLAG_INTRA_REFRESH;
    }
    this.header = {
      magic: "qovf",
      // v3.10: version 3 is the only produced version; lossless streams are v3
      // files with quality 0 and LOSSY_MODE off (v1/v2 are deprecated)
      version: QOV_VERSION_LOSSY,
      flags,
      width,
      height,
      frameRateNum,
      frameRateDen,
      totalFrames: 0,
      audioChannels,
      audioRate,
      colorspace,
      quality: this.lossyMode ? this.quality : void 0,
      yQuantBase: this.lossyParams?.yQuant,
      uvQuantBase: this.lossyParams?.uvQuant,
      temporalThresh: this.lossyParams?.temporalThresh,
      dctQpBase: this.lossyParams?.dctQp
    };
    if (audioChannels > 0 && audioRate > 0) {
      this.qoaEncoder = new QoaEncoder(audioChannels, audioRate);
    }
    this.compressionEnabled = compressionEnabled;
    this.isYuvMode = colorspace >= 16 && colorspace <= 19;
    this.hasAlpha = (flags & QOV_FLAG_HAS_ALPHA) !== 0 || colorspace === QOV_COLORSPACE_YUVA420;
    this.motionEnabled = (flags & QOV_FLAG_HAS_MOTION) !== 0;
    this.intraDctKeyframes = (flags & QOV_FLAG_INTRA_DCT_KF) !== 0;
    this.intraRefresh = (flags & QOV_FLAG_INTRA_REFRESH) !== 0;
    this.expGolomb = (flags & QOV_FLAG_EXP_GOLOB) !== 0;
    console.log(`[Encoder] Created with colorspace: 0x${colorspace.toString(16)}, YUV mode: ${this.isYuvMode}, hasAlpha: ${this.hasAlpha}, compression: ${compressionEnabled}, lossy: ${this.lossyMode}, quality: ${this.quality}`);
    const pixelsPerFrame = width * height;
    const estimatedBytesPerFrame = Math.max(pixelsPerFrame / 4, 1e4);
    this.buffer = new GrowableBuffer(Math.max(estimatedBytesPerFrame * 10, 1024 * 1024));
    if (compressionEnabled) {
      this.frameBuffer = new GrowableBuffer(Math.max(estimatedBytesPerFrame * 2, 256 * 1024));
    }
    this.resetRgbIndex();
  }
  resetRgbIndex() {
    for (let i = 0; i < 64; i++) {
      this.rgbIndex[i] = { r: 0, g: 0, b: 0, a: 0 };
    }
    this.prevPixel = { r: 0, g: 0, b: 0, a: 255 };
  }
  // Current write target (main buffer or frame buffer for compression)
  activeBuffer = null;
  getWriteBuffer() {
    return this.activeBuffer || this.buffer;
  }
  writeU8(v) {
    this.getWriteBuffer().writeByte(v);
  }
  writeU16(v) {
    this.getWriteBuffer().writeU16(v);
  }
  writeU32(v) {
    this.getWriteBuffer().writeU32(v);
  }
  // Start encoding frame data to temporary buffer (for compression)
  startFrameData() {
    if (this.compressionEnabled && this.frameBuffer) {
      this.frameBuffer = new GrowableBuffer(256 * 1024);
      this.activeBuffer = this.frameBuffer;
    }
  }
  // Finish frame data and write compressed/uncompressed chunk to main buffer
  finishFrameData(chunkType, baseFlags, timestamp) {
    if (!this.compressionEnabled || !this.frameBuffer) {
      return;
    }
    const chunkStart = this.buffer.getSize();
    const frameData = this.frameBuffer.toUint8Array();
    const uncompressedSize = frameData.length;
    this.activeBuffer = null;
    if (this.rangeCoding && (baseFlags & QOV_CHUNK_FLAG_DCT_BLOCKS) !== 0) {
      const rc = rangeEncode(frameData);
      const chunkFlags = (baseFlags | QOV_CHUNK_FLAG_RANGE) & ~QOV_CHUNK_FLAG_COMPRESSED;
      const chunkSize = rc.length + 4;
      this.buffer.writeByte(chunkType);
      this.buffer.writeByte(chunkFlags);
      this.buffer.writeU32(chunkSize);
      this.buffer.writeU32(timestamp);
      this.buffer.writeU32(uncompressedSize);
      for (let i = 0; i < rc.length; i++) this.buffer.writeByte(rc[i]);
      this.emitChunk(chunkStart);
      return;
    }
    const compressed = lz4Compress(frameData);
    if (compressed) {
      const chunkFlags = baseFlags | QOV_CHUNK_FLAG_COMPRESSED;
      const chunkSize = compressed.length + 4;
      this.buffer.writeByte(chunkType);
      this.buffer.writeByte(chunkFlags);
      this.buffer.writeU32(chunkSize);
      this.buffer.writeU32(timestamp);
      this.buffer.writeU32(uncompressedSize);
      for (let i = 0; i < compressed.length; i++) {
        this.buffer.writeByte(compressed[i]);
      }
      this.emitChunk(chunkStart);
    } else {
      const chunkFlags = baseFlags;
      const chunkSize = uncompressedSize;
      this.buffer.writeByte(chunkType);
      this.buffer.writeByte(chunkFlags);
      this.buffer.writeU32(chunkSize);
      this.buffer.writeU32(timestamp);
      for (let i = 0; i < frameData.length; i++) {
        this.buffer.writeByte(frameData[i]);
      }
      this.emitChunk(chunkStart);
    }
  }
  colorHash(c) {
    return (c.r * 3 + c.g * 5 + c.b * 7 + c.a * 11) % 64;
  }
  writeHeader() {
    this.writeU8(113);
    this.writeU8(111);
    this.writeU8(118);
    this.writeU8(102);
    this.writeU8(this.header.version);
    this.writeU8(this.header.flags);
    this.writeU16(this.header.width);
    this.writeU16(this.header.height);
    this.writeU16(this.header.frameRateNum);
    this.writeU16(this.header.frameRateDen);
    this.writeU32(0);
    this.writeU8(this.header.audioChannels);
    this.writeU8(this.header.audioRate >> 16 & 255);
    this.writeU8(this.header.audioRate >> 8 & 255);
    this.writeU8(this.header.audioRate & 255);
    this.writeU8(this.header.colorspace);
    this.writeU8(this.lossyMode ? this.quality : 0);
    if (this.header.version === QOV_VERSION_LOSSY) {
      this.writeU8(this.lossyParams?.yQuant ?? 0);
      this.writeU8(this.lossyParams?.uvQuant ?? 0);
      this.writeU8(this.lossyParams?.temporalThresh ?? 0);
      this.writeU8(this.lossyParams?.dctQp ?? 0);
      this.writeU32(0);
    }
  }
  // Quantize a plane value for lossy encoding
  quantizePlaneValue(value, quantStep) {
    if (quantStep <= 1) return value;
    return Math.max(0, Math.min(255, Math.round(value / quantStep) * quantStep));
  }
  // Quantize a YUV plane for lossy encoding
  quantizePlane(plane, quantStep) {
    if (!this.lossyMode || quantStep <= 1) return plane;
    const result = new Uint8Array(plane.length);
    for (let i = 0; i < plane.length; i++) {
      result[i] = this.quantizePlaneValue(plane[i], quantStep);
    }
    return result;
  }
  // Check if two pixel values are similar within threshold (for lossy temporal encoding)
  valuesAreSimilar(a, b, threshold) {
    return Math.abs(a - b) <= threshold;
  }
  // Check if two pixels are similar within threshold (for lossy P-frames)
  pixelsAreSimilar(c, ref, threshold) {
    return this.valuesAreSimilar(c.r, ref.r, threshold) && this.valuesAreSimilar(c.g, ref.g, threshold) && this.valuesAreSimilar(c.b, ref.b, threshold) && this.valuesAreSimilar(c.a, ref.a, Math.floor(threshold / 2));
  }
  // Quantize RGBA pixel for lossy encoding (perceptual quantization via YUV)
  quantizePixel(c) {
    if (!this.lossyMode || !this.lossyParams) return c;
    const yQuant = this.lossyParams.yQuant;
    const uvQuant = this.lossyParams.uvQuant;
    let y = Math.floor((66 * c.r + 129 * c.g + 25 * c.b + 128) / 256);
    let cb = Math.floor((-38 * c.r - 74 * c.g + 112 * c.b + 128) / 256);
    let cr = Math.floor((112 * c.r - 94 * c.g - 18 * c.b + 128) / 256);
    y = 16 + y;
    cb = 128 + cb;
    cr = 128 + cr;
    y = Math.round(y / yQuant) * yQuant;
    cb = Math.round(cb / uvQuant) * uvQuant;
    cr = Math.round(cr / uvQuant) * uvQuant;
    const cy = y - 16;
    const d = cb - 128;
    const e = cr - 128;
    return {
      r: Math.max(0, Math.min(255, Math.floor((298 * cy + 409 * e + 128) / 256))),
      g: Math.max(0, Math.min(255, Math.floor((298 * cy - 100 * d - 208 * e + 128) / 256))),
      b: Math.max(0, Math.min(255, Math.floor((298 * cy + 516 * d + 128) / 256))),
      a: c.a
      // Alpha unchanged
    };
  }
  writeSync(frameNumber, timestamp) {
    const start = this.buffer.getSize();
    this.writeU8(QOV_CHUNK_SYNC);
    this.writeU8(0);
    this.writeU32(8);
    this.writeU32(timestamp);
    this.writeU8(81);
    this.writeU8(79);
    this.writeU8(86);
    this.writeU8(83);
    this.writeU32(frameNumber);
    this.emitChunk(start);
  }
  // Streaming hook: complete QOV chunk bytes as they are written to the
  // main buffer (sync markers and frame-buffer-path chunks — i.e. all video
  // chunks when compression is enabled). Observers must not modify the array.
  onChunk;
  // v3.8: lossy DCT chunk payloads use the adaptive range coder (flag 0x08)
  rangeCoding;
  // The QOV file header bytes (24, or 32 in lossy mode) — valid at any
  // point in the stream, O(header) regardless of how much has been encoded
  // (QOV-S CONFIG payload, spec section 2.1).
  headerBytes() {
    const size = this.header.version === QOV_VERSION_LOSSY ? 32 : 24;
    return this.buffer.copyHead(size);
  }
  emitChunk(start) {
    if (!this.onChunk) return;
    const bytes = this.buffer.sliceFrom(start);
    this.onChunk(bytes, bytes[0]);
  }
  writeEndMarker() {
    for (let i = 0; i < 7; i++) this.writeU8(0);
    this.writeU8(1);
  }
  // Encode keyframe in YUV mode
  encodeYuvKeyframe(pixels, timestamp) {
    const frameNumber = this.frameCount++;
    const { width, height, colorspace } = this.header;
    if (this.header.flags & QOV_FLAG_HAS_INDEX) {
      this.keyframes.push({
        frameNumber,
        offset: this.buffer.getSize(),
        timestamp
      });
    }
    this.writeSync(frameNumber, timestamp);
    let planes;
    if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
      planes = rgbaToYuv420Planes(pixels, width, height, this.hasAlpha);
    } else if (colorspace === QOV_COLORSPACE_YUV422) {
      planes = rgbaToYuv422Planes(pixels, width, height, this.hasAlpha);
    } else {
      planes = rgbaToYuv444Planes(pixels, width, height, this.hasAlpha);
    }
    if (this.lossyMode && !this.intraDctKeyframes && this.lossyParams) {
      planes.yPlane = this.quantizePlane(planes.yPlane, this.lossyParams.yQuant);
      planes.uPlane = this.quantizePlane(planes.uPlane, this.lossyParams.uvQuant);
      planes.vPlane = this.quantizePlane(planes.vPlane, this.lossyParams.uvQuant);
      if (planes.aPlane) {
        planes.aPlane = this.quantizePlane(planes.aPlane, this.lossyParams.yQuant);
      }
    }
    const kfFlags = this.lossyMode && this.intraDctKeyframes ? QOV_CHUNK_FLAG_YUV | QOV_CHUNK_FLAG_DCT_BLOCKS | (this.expGolomb ? QOV_CHUNK_FLAG_EXP_GOLOB : 0) : QOV_CHUNK_FLAG_YUV;
    if (this.compressionEnabled) {
      this.startFrameData();
      if (this.lossyMode && this.intraDctKeyframes) {
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        this.encodeIntraPlaneDct(planes.yPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, this.expGolomb);
        this.encodeIntraPlaneDct(planes.uPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, this.expGolomb);
        this.encodeIntraPlaneDct(planes.vPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, this.expGolomb);
        if (planes.aPlane) {
          this.encodeIntraPlaneDct(planes.aPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, this.expGolomb);
        }
      } else {
        this.encodeYuvPlaneKeyframe(planes.yPlane);
        this.encodeYuvPlaneKeyframe(planes.uPlane);
        this.encodeYuvPlaneKeyframe(planes.vPlane);
        if (planes.aPlane) {
          this.encodeYuvPlaneKeyframe(planes.aPlane);
        }
      }
      this.writeEndMarker();
      this.finishFrameData(QOV_CHUNK_KEYFRAME, kfFlags, timestamp);
    } else {
      const headerPos = this.buffer.getSize();
      this.writeU8(QOV_CHUNK_KEYFRAME);
      this.writeU8(kfFlags);
      this.writeU32(0);
      this.writeU32(timestamp);
      const dataStart = this.buffer.getSize();
      if (this.lossyMode && this.intraDctKeyframes) {
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        this.encodeIntraPlaneDct(planes.yPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, this.expGolomb);
        this.encodeIntraPlaneDct(planes.uPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, this.expGolomb);
        this.encodeIntraPlaneDct(planes.vPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, this.expGolomb);
        if (planes.aPlane) {
          this.encodeIntraPlaneDct(planes.aPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, this.expGolomb);
        }
      } else {
        this.encodeYuvPlaneKeyframe(planes.yPlane);
        this.encodeYuvPlaneKeyframe(planes.uPlane);
        this.encodeYuvPlaneKeyframe(planes.vPlane);
        if (planes.aPlane) {
          this.encodeYuvPlaneKeyframe(planes.aPlane);
        }
      }
      this.writeEndMarker();
      const chunkSize = this.buffer.getSize() - dataStart;
      this.buffer.setByte(headerPos + 2, chunkSize >> 24 & 255);
      this.buffer.setByte(headerPos + 3, chunkSize >> 16 & 255);
      this.buffer.setByte(headerPos + 4, chunkSize >> 8 & 255);
      this.buffer.setByte(headerPos + 5, chunkSize & 255);
    }
    this.prevYPlane = planes.yPlane;
    this.prevUPlane = planes.uPlane;
    this.prevVPlane = planes.vPlane;
    this.prevAPlane = planes.aPlane || null;
    this.prevFrame = new Uint8ClampedArray(pixels);
  }
  // Encode a single plane for keyframe
  encodeYuvPlaneKeyframe(plane) {
    const size = plane.length;
    let prevVal = 0;
    let run = 0;
    const index = new Array(64).fill(-1);
    for (let i = 0; i < size; i++) {
      const val = plane[i];
      if (val === prevVal) {
        run++;
        if (run === 62 || i === size - 1) {
          this.writeU8(192 | run - 1);
          run = 0;
        }
        continue;
      }
      if (run > 0) {
        this.writeU8(192 | run - 1);
        run = 0;
      }
      const idx = val * 3 % 64;
      if (index[idx] === val && i > 0) {
        if (index[idx] === -1) {
          console.error(`[Encoder] YUV keyframe: Emitting INDEX(${idx}) for uninitialized slot! val=${val}, i=${i}`);
        }
        this.writeU8(idx);
      } else {
        const d = val - prevVal;
        if (d >= -8 && d <= 7) {
          this.writeU8(64 | d + 8 & 15);
        } else if (d >= -32 && d <= 31) {
          this.writeU8(128 | d + 32);
        } else {
          this.writeU8(254);
          this.writeU8(val);
        }
      }
      index[idx] = val;
      prevVal = val;
    }
  }
  // Encode a single plane for P-frame (temporal)
  encodeYuvPlanePFrame(plane, prevPlane, temporalThresh = 0) {
    const size = plane.length;
    let skip = 0;
    const index = new Array(64).fill(-1);
    for (let i = 0; i < size; i++) {
      const val = plane[i];
      const refVal = prevPlane[i];
      const isSimilar = temporalThresh > 0 ? Math.abs(val - refVal) <= temporalThresh : val === refVal;
      if (isSimilar) {
        skip++;
        if (skip === 62 || i === size - 1) {
          this.writeU8(192 | skip - 1);
          skip = 0;
        }
        continue;
      }
      if (skip > 0) {
        if (skip <= 62) {
          this.writeU8(192 | skip - 1);
        } else {
          this.writeU8(0);
          this.writeU16(skip);
        }
        skip = 0;
      }
      const d = val - refVal;
      const idx = val * 3 % 64;
      if (d >= -8 && d <= 7) {
        this.writeU8(64 | d + 8 & 15);
        index[idx] = val;
      } else if (d >= -32 && d <= 31) {
        this.writeU8(128 | d + 32);
        index[idx] = val;
      } else {
        if (index[idx] === val && idx !== 0) {
          this.writeU8(idx);
        } else {
          this.writeU8(254);
          this.writeU8(val);
          index[idx] = val;
        }
      }
    }
    if (skip > 0) {
      if (skip <= 62) {
        this.writeU8(192 | skip - 1);
      } else {
        this.writeU8(0);
        this.writeU16(skip);
      }
    }
  }
  // Encode P-frame in YUV mode
  // Intra DCT plane coding (spec §3.4.3): DC-predicted 8x8 blocks. `plane`
  // doubles as the reconstruction buffer and ends up holding the decoded
  // values, so the caller can use it directly as the P-frame reference.
  dctCoeffs = new Float32Array(64);
  dctRec = new Float32Array(64);
  dctOut = new Float32Array(64);
  dctQv = new Int32Array(64);
  /**
   * Quantizes one 8x8 residual block from blockBuf, writes the op/delta/DC/AC
   * stream (spec §3.4.2) and returns the IDCT'd reconstruction. Shared by the
   * inter, intra-keyframe and refresh-band block coders; mirrors
   * qov__enc_dct_emit. The returned buffer is reused until the next call.
   */
  writeDctBlock(blockBuf, quant, opType, scale, eg = false, bare = false) {
    const coeffs = this.dctCoeffs;
    forwardDCT(blockBuf, coeffs);
    if (!bare) {
      this.writeU8(opType);
      this.writeU8(64 + (this.lossyParams.dctQp - this.dctQpBase));
    }
    if (eg) {
      const qv = this.dctQv;
      qv[0] = Math.round(coeffs[0] * scale / quant[0]);
      for (let k2 = 1; k2 < 64; k2++) {
        const prod = coeffs[ZIGZAG[k2]] * scale / quant[ZIGZAG[k2]];
        qv[k2] = prod > -1 && prod < 1 ? 0 : Math.round(prod);
      }
      const w = new BitWriter();
      w.se(qv[0]);
      let k = 1;
      for (; ; ) {
        let run = 0;
        while (k + run < 64 && qv[k + run] === 0) run++;
        if (k + run >= 64) {
          w.ue(64 - k);
          break;
        }
        w.ue(run);
        w.se(qv[k + run]);
        k += run + 1;
      }
      for (const b of w.flush()) this.writeU8(b);
      const recCoeffs2 = this.dctRec;
      recCoeffs2[0] = qv[0] * quant[0] / scale;
      for (let k2 = 1; k2 < 64; k2++) recCoeffs2[ZIGZAG[k2]] = qv[k2] * quant[ZIGZAG[k2]] / scale;
      const rec2 = this.dctOut;
      inverseDCTRaw(recCoeffs2, rec2);
      return rec2;
    }
    const dcVal = Math.round(coeffs[0] * scale / quant[0]);
    this.writeU16(dcVal & 65535);
    let zeroRun = 0;
    for (let k = 1; k < 64; k++) {
      const zigzagIdx = ZIGZAG[k];
      const prod = coeffs[zigzagIdx] * scale / quant[zigzagIdx];
      const qVal = prod > -1 && prod < 1 ? 0 : Math.round(prod);
      if (qVal === 0) {
        zeroRun++;
      } else {
        while (zeroRun >= 16) {
          this.writeU8(240);
          zeroRun -= 16;
        }
        let size = 0;
        if (qVal >= -128 && qVal <= 127) size = 1;
        else if (qVal >= -32768 && qVal <= 32767) size = 2;
        else if (qVal >= -8388608 && qVal <= 8388607) size = 3;
        else size = 4;
        this.writeU8(zeroRun << 4 | size);
        for (let sh = size - 1; sh >= 0; sh--) {
          this.writeU8(qVal >> 8 * sh & 255);
        }
        zeroRun = 0;
      }
    }
    this.writeU8(0);
    const recCoeffs = this.dctRec;
    recCoeffs[0] = dcVal * quant[0] / scale;
    for (let k = 1; k < 64; k++) {
      const z = ZIGZAG[k];
      const prod = coeffs[z] * scale / quant[z];
      const qVal = prod > -1 && prod < 1 ? 0 : Math.round(prod);
      recCoeffs[z] = qVal * quant[z] / scale;
    }
    const rec = this.dctOut;
    inverseDCTRaw(recCoeffs, rec);
    return rec;
  }
  encodeIntraPlaneDct(plane, w, h, quant, opType, eg = false) {
    const qpBase = this.lossyParams?.dctQp ?? 20;
    const scale = 1 / (0.1 + qpBase * 0.1);
    const blocksX = Math.ceil(w / 8);
    const blocksY = Math.ceil(h / 8);
    let skipCount = 0;
    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        const x0 = bx * 8;
        const y0 = by * 8;
        const pred = intraPred(plane, w, h, x0, y0);
        const blockBuf = new Float32Array(64);
        let diffSum = 0;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const px = x0 + x;
            const py = y0 + y;
            if (px >= w || py >= h) {
              blockBuf[y * 8 + x] = 0;
              continue;
            }
            const res = plane[py * w + px] - pred;
            blockBuf[y * 8 + x] = res;
            diffSum += Math.abs(res);
          }
        }
        if (diffSum < 32 + qpBase * 16) {
          for (let y = 0; y < 8; y++) {
            if (y0 + y >= h) break;
            for (let x = 0; x < 8; x++) {
              if (x0 + x >= w) break;
              plane[(y0 + y) * w + x0 + x] = pred;
            }
          }
          skipCount++;
          continue;
        }
        while (skipCount > 0) {
          this.writeU8(QOV_OP_DCT_SKIP);
          const count = Math.min(skipCount, 255);
          this.writeU8(count);
          skipCount -= count;
        }
        const rec = this.writeDctBlock(blockBuf, quant, opType, scale, eg);
        for (let y = 0; y < 8; y++) {
          if (y0 + y >= h) break;
          for (let x = 0; x < 8; x++) {
            if (x0 + x >= w) break;
            const idx = (y0 + y) * w + x0 + x;
            plane[idx] = Math.max(0, Math.min(255, pred + rec[y * 8 + x]));
          }
        }
      }
    }
    while (skipCount > 0) {
      this.writeU8(QOV_OP_DCT_SKIP);
      const count = Math.min(skipCount, 255);
      this.writeU8(count);
      skipCount -= count;
    }
  }
  flushDctSkips(skipCount, structured = false) {
    if (structured) {
      while (skipCount >= 255) {
        this.writeU8(255);
        skipCount -= 255;
      }
      this.writeU8(skipCount);
      return;
    }
    while (skipCount > 0) {
      this.writeU8(QOV_OP_DCT_SKIP);
      const count = Math.min(skipCount, 255);
      this.writeU8(count);
      skipCount -= count;
    }
  }
  encodePlaneDct(curr, prev, next, w, h, quant, opType, blockBuf, bandR0 = -1, bandR1 = -1, eg = false, structured = false) {
    const qpBase = this.lossyParams?.dctQp ?? 20;
    const scale = 1 / (0.1 + qpBase * 0.1);
    const blocksX = Math.ceil(w / 8);
    const blocksY = Math.ceil(h / 8);
    let skipCount = 0;
    if (structured) {
      this.writeU8(64 + (this.lossyParams.dctQp - this.dctQpBase));
    }
    for (let by = 0; by < blocksY; by++) {
      const inBand = by >= bandR0 && by < bandR1;
      for (let bx = 0; bx < blocksX; bx++) {
        const x0 = bx * 8;
        const y0 = by * 8;
        if (inBand) {
          const pred = intraPred(next, w, h, x0, y0);
          let diffSum2 = 0;
          for (let y = 0; y < 8; y++) {
            const py = y0 + y;
            for (let x = 0; x < 8; x++) {
              const px = x0 + x;
              if (px >= w || py >= h) {
                blockBuf[y * 8 + x] = 0;
                continue;
              }
              const res = curr[py * w + px] - pred;
              blockBuf[y * 8 + x] = res;
              diffSum2 += Math.abs(res);
            }
          }
          if (diffSum2 < 32 + qpBase * 16) {
            for (let y = 0; y < 8; y++) {
              const py = y0 + y;
              if (py >= h) continue;
              for (let x = 0; x < 8; x++) {
                const px = x0 + x;
                if (px >= w) continue;
                next[py * w + px] = pred;
              }
            }
            skipCount++;
            continue;
          }
          this.flushDctSkips(skipCount, structured);
          skipCount = 0;
          const rec2 = this.writeDctBlock(blockBuf, quant, opType, scale, eg, structured);
          for (let y = 0; y < 8; y++) {
            const py = y0 + y;
            if (py >= h) continue;
            for (let x = 0; x < 8; x++) {
              const px = x0 + x;
              if (px >= w) continue;
              const idx = py * w + px;
              next[idx] = Math.max(0, Math.min(255, pred + rec2[y * 8 + x]));
            }
          }
          continue;
        }
        let hasContent = false;
        let diffSum = 0;
        for (let y = 0; y < 8; y++) {
          const py = y0 + y;
          for (let x = 0; x < 8; x++) {
            const px = x0 + x;
            if (px >= w || py >= h) {
              blockBuf[y * 8 + x] = 0;
              continue;
            }
            const idx = py * w + px;
            const res = curr[idx] - prev[idx];
            blockBuf[y * 8 + x] = res;
            diffSum += Math.abs(res);
          }
        }
        if (diffSum < 32 + qpBase * 16) {
          hasContent = false;
        } else {
          hasContent = true;
        }
        if (!hasContent) {
          skipCount++;
          for (let y = 0; y < 8; y++) {
            const py = y0 + y;
            if (py >= h) continue;
            for (let x = 0; x < 8; x++) {
              const px = x0 + x;
              if (px >= w) continue;
              const idx = py * w + px;
              next[idx] = prev[idx];
            }
          }
          continue;
        }
        this.flushDctSkips(skipCount, structured);
        skipCount = 0;
        const rec = this.writeDctBlock(blockBuf, quant, opType, scale, eg, structured);
        for (let y = 0; y < 8; y++) {
          const py = y0 + y;
          if (py >= h) continue;
          for (let x = 0; x < 8; x++) {
            const px = x0 + x;
            if (px >= w) continue;
            const idx = py * w + px;
            const res = rec[y * 8 + x];
            next[idx] = Math.max(0, Math.min(255, prev[idx] + res));
          }
        }
      }
    }
    this.flushDctSkips(skipCount, structured);
    skipCount = 0;
  }
  encodeYuvPFrame(pixels, timestamp) {
    if (!this.prevYPlane || !this.prevUPlane || !this.prevVPlane) {
      this.encodeYuvKeyframe(pixels, timestamp);
      return;
    }
    this.frameCount++;
    const { width, height, colorspace } = this.header;
    let planes;
    if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
      planes = rgbaToYuv420Planes(pixels, width, height, this.hasAlpha);
    } else if (colorspace === QOV_COLORSPACE_YUV422) {
      planes = rgbaToYuv422Planes(pixels, width, height, this.hasAlpha);
    } else {
      planes = rgbaToYuv444Planes(pixels, width, height, this.hasAlpha);
    }
    if (this.lossyMode && this.lossyParams) {
      planes.yPlane = this.quantizePlane(planes.yPlane, this.lossyParams.yQuant);
      planes.uPlane = this.quantizePlane(planes.uPlane, this.lossyParams.uvQuant);
      planes.vPlane = this.quantizePlane(planes.vPlane, this.lossyParams.uvQuant);
      if (planes.aPlane) {
        planes.aPlane = this.quantizePlane(planes.aPlane, this.lossyParams.yQuant);
      }
    }
    const temporalThresh = this.lossyMode && this.lossyParams ? this.lossyParams.temporalThresh : 0;
    let mv = null;
    let refY = this.prevYPlane, refU = this.prevUPlane, refV = this.prevVPlane, refA = this.prevAPlane;
    if (this.motionEnabled) {
      mv = estimateMotion(planes.yPlane, this.prevYPlane, width, height, {
        sadSkipThreshold: temporalThresh > 0 ? temporalThresh * 5 : 0,
        useDiamond: this.lossyMode,
        minMovedBlocks: Math.max(4, Math.ceil(5e-3 * Math.ceil(width / 16) * Math.ceil(height / 16))),
        halfPel: this.lossyMode && this.isYuvMode
      });
      if (mv) {
        const cm = chromaMotionParams(colorspace);
        const { w: mvUvW, h: mvUvH } = chromaPlaneDims(colorspace, width, height);
        refY = new Uint8Array(width * height);
        compensatePlane(this.prevYPlane, width, height, mv, refY, 1, 1, 0, 0);
        refU = new Uint8Array(mvUvW * mvUvH);
        compensatePlane(this.prevUPlane, mvUvW, mvUvH, mv, refU, cm.sx, cm.sy, cm.shx, cm.shy);
        refV = new Uint8Array(mvUvW * mvUvH);
        compensatePlane(this.prevVPlane, mvUvW, mvUvH, mv, refV, cm.sx, cm.sy, cm.shx, cm.shy);
        if (planes.aPlane && this.prevAPlane) {
          refA = new Uint8Array(width * height);
          compensatePlane(this.prevAPlane, width, height, mv, refA, 1, 1, 0, 0);
        }
      }
    }
    const motionFlag = mv ? QOV_CHUNK_FLAG_MOTION : 0;
    const useDct = (this.header.flags & QOV_FLAG_DCT_ENABLED) !== 0;
    const refresh = useDct && this.intraRefresh;
    const band = refresh ? this.frameCount % QOV_INTRA_REFRESH_BANDS : -1;
    const refreshFlag = refresh ? QOV_CHUNK_FLAG_REFRESH_BAND : 0;
    if (useDct) {
      let chunkHeaderPos = -1;
      let chunkDataStart = -1;
      if (this.compressionEnabled) {
        this.startFrameData();
        if (refresh) this.writeU8(band);
        if (mv) writeMvBlock(mv, (v) => this.writeU8(v), (v) => this.writeU16(v));
      } else {
        chunkHeaderPos = this.buffer.getSize();
        this.writeU8(QOV_CHUNK_PFRAME);
        this.writeU8(QOV_CHUNK_FLAG_YUV | QOV_CHUNK_FLAG_DCT_BLOCKS | motionFlag | refreshFlag | (this.expGolomb ? QOV_CHUNK_FLAG_EXP_GOLOB : 0) | (this.structuredPFrames ? QOV_CHUNK_FLAG_STRUCTURED : 0));
        this.writeU32(0);
        this.writeU32(timestamp);
        chunkDataStart = this.buffer.getSize();
        if (refresh) this.writeU8(band);
        if (mv) writeMvBlock(mv, (v) => this.writeU8(v), (v) => this.writeU16(v));
      }
      const blockBuf = new Float32Array(64);
      const nextY = new Uint8Array(planes.yPlane.length);
      const nextU = new Uint8Array(planes.uPlane.length);
      const nextV = new Uint8Array(planes.vPlane.length);
      const { h: uvHb } = chromaPlaneDims(colorspace, width, height);
      const rowsY = Math.ceil(height / 8);
      const rowsC = Math.ceil(uvHb / 8);
      const yr0 = band < 0 ? -1 : Math.floor(rowsY * band / QOV_INTRA_REFRESH_BANDS);
      const yr1 = band < 0 ? -1 : Math.floor(rowsY * (band + 1) / QOV_INTRA_REFRESH_BANDS);
      const cr0 = band < 0 ? -1 : Math.floor(rowsC * band / QOV_INTRA_REFRESH_BANDS);
      const cr1 = band < 0 ? -1 : Math.floor(rowsC * (band + 1) / QOV_INTRA_REFRESH_BANDS);
      this.encodePlaneDct(planes.yPlane, refY, nextY, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, blockBuf, yr0, yr1, this.expGolomb, this.structuredPFrames);
      const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
      this.encodePlaneDct(planes.uPlane, refU, nextU, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, blockBuf, cr0, cr1, this.expGolomb, this.structuredPFrames);
      this.encodePlaneDct(planes.vPlane, refV, nextV, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, blockBuf, cr0, cr1, this.expGolomb, this.structuredPFrames);
      this.prevYPlane = nextY;
      this.prevUPlane = nextU;
      this.prevVPlane = nextV;
      if (planes.aPlane && refA) {
        const nextA = new Uint8Array(planes.aPlane.length);
        this.encodePlaneDct(planes.aPlane, refA, nextA, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, blockBuf, yr0, yr1, this.expGolomb, this.structuredPFrames);
        this.prevAPlane = nextA;
      }
      this.writeEndMarker();
      if (this.compressionEnabled) {
        this.finishFrameData(QOV_CHUNK_PFRAME, QOV_CHUNK_FLAG_YUV | QOV_CHUNK_FLAG_DCT_BLOCKS | motionFlag | refreshFlag | (this.expGolomb ? QOV_CHUNK_FLAG_EXP_GOLOB : 0) | (this.structuredPFrames ? QOV_CHUNK_FLAG_STRUCTURED : 0), timestamp);
      } else {
        const chunkSize = this.buffer.getSize() - chunkDataStart;
        this.buffer.setByte(chunkHeaderPos + 2, chunkSize >> 24 & 255);
        this.buffer.setByte(chunkHeaderPos + 3, chunkSize >> 16 & 255);
        this.buffer.setByte(chunkHeaderPos + 4, chunkSize >> 8 & 255);
        this.buffer.setByte(chunkHeaderPos + 5, chunkSize & 255);
      }
    } else if (this.compressionEnabled) {
      this.startFrameData();
      if (mv) writeMvBlock(mv, (v) => this.writeU8(v), (v) => this.writeU16(v));
      this.encodeYuvPlanePFrame(planes.yPlane, refY, temporalThresh);
      this.encodeYuvPlanePFrame(planes.uPlane, refU, temporalThresh);
      this.encodeYuvPlanePFrame(planes.vPlane, refV, temporalThresh);
      if (planes.aPlane && refA) {
        this.encodeYuvPlanePFrame(planes.aPlane, refA, Math.floor(temporalThresh / 2));
      }
      this.writeEndMarker();
      this.finishFrameData(QOV_CHUNK_PFRAME, QOV_CHUNK_FLAG_YUV | motionFlag, timestamp);
      this.prevYPlane = planes.yPlane;
      this.prevUPlane = planes.uPlane;
      this.prevVPlane = planes.vPlane;
      this.prevAPlane = planes.aPlane || null;
    } else {
      const headerPos = this.buffer.getSize();
      this.writeU8(QOV_CHUNK_PFRAME);
      this.writeU8(QOV_CHUNK_FLAG_YUV | motionFlag);
      this.writeU32(0);
      this.writeU32(timestamp);
      const dataStart = this.buffer.getSize();
      if (mv) writeMvBlock(mv, (v) => this.writeU8(v), (v) => this.writeU16(v));
      this.encodeYuvPlanePFrame(planes.yPlane, refY, temporalThresh);
      this.encodeYuvPlanePFrame(planes.uPlane, refU, temporalThresh);
      this.encodeYuvPlanePFrame(planes.vPlane, refV, temporalThresh);
      if (planes.aPlane && refA) {
        this.encodeYuvPlanePFrame(planes.aPlane, refA, Math.floor(temporalThresh / 2));
      }
      this.writeEndMarker();
      const chunkSize = this.buffer.getSize() - dataStart;
      this.buffer.setByte(headerPos + 2, chunkSize >> 24 & 255);
      this.buffer.setByte(headerPos + 3, chunkSize >> 16 & 255);
      this.buffer.setByte(headerPos + 4, chunkSize >> 8 & 255);
      this.buffer.setByte(headerPos + 5, chunkSize & 255);
      this.prevYPlane = planes.yPlane;
      this.prevUPlane = planes.uPlane;
      this.prevVPlane = planes.vPlane;
      if (planes.aPlane && this.prevAPlane) {
        this.prevAPlane = planes.aPlane;
      }
    }
    this.prevFrame = new Uint8ClampedArray(pixels);
  }
  /**
   * Adaptive streaming API (spec v3.6 §4.1): change the encoder quality
   * mid-stream. The file header keeps the start-time quality; the new quality
   * becomes decoder-visible through the per-block qp_delta of subsequently
   * coded DCT blocks. Lossy streams only (quality 1-99); switches to the
   * standard §6.2 quality derivation.
   */
  setQuality(quality) {
    if (!this.lossyMode) throw new Error("setQuality: stream is not lossy");
    if (!Number.isInteger(quality) || quality < 1 || quality > 99) {
      throw new Error(`setQuality: quality ${quality} outside lossy range 1-99`);
    }
    this.lossyParams = deriveLossyParams(quality);
    this.quality = quality;
  }
  /**
   * Adaptive streaming API: drop the stored reference frame. The next
   * encodePFrame call automatically emits a keyframe instead. Use when a
   * receiver reports unrecoverable loss or before resuming after a pause.
   */
  dropReference() {
    this.prevFrame = null;
    this.prevYPlane = null;
    this.prevUPlane = null;
    this.prevVPlane = null;
    this.prevAPlane = null;
  }
  encodeKeyframe(pixels, timestamp) {
    if (this.isYuvMode) {
      this.encodeYuvKeyframe(pixels, timestamp);
      return;
    }
    const frameNumber = this.frameCount++;
    const pixelCount = this.header.width * this.header.height;
    if (this.header.flags & QOV_FLAG_HAS_INDEX) {
      this.keyframes.push({
        frameNumber,
        offset: this.buffer.getSize(),
        timestamp
      });
    }
    this.writeSync(frameNumber, timestamp);
    this.resetRgbIndex();
    const quantizedFrame = this.lossyMode ? new Uint8ClampedArray(pixels.length) : null;
    const encodeRgbKeyframeData = () => {
      let run = 0;
      for (let px = 0; px < pixelCount; px++) {
        const offset = px * 4;
        const c = this.quantizePixel({
          r: pixels[offset],
          g: pixels[offset + 1],
          b: pixels[offset + 2],
          a: pixels[offset + 3]
        });
        if (quantizedFrame) {
          quantizedFrame[offset] = c.r;
          quantizedFrame[offset + 1] = c.g;
          quantizedFrame[offset + 2] = c.b;
          quantizedFrame[offset + 3] = c.a;
        }
        if (c.r === this.prevPixel.r && c.g === this.prevPixel.g && c.b === this.prevPixel.b && c.a === this.prevPixel.a) {
          run++;
          if (run === 62 || px === pixelCount - 1) {
            this.writeU8(192 | run - 1);
            run = 0;
          }
          continue;
        }
        if (run > 0) {
          this.writeU8(192 | run - 1);
          run = 0;
        }
        const idx = this.colorHash(c);
        const indexed = this.rgbIndex[idx];
        if (indexed.r === c.r && indexed.g === c.g && indexed.b === c.b && indexed.a === c.a) {
          this.writeU8(idx);
        } else {
          const dr = c.r - this.prevPixel.r;
          const dg = c.g - this.prevPixel.g;
          const db = c.b - this.prevPixel.b;
          const da = c.a - this.prevPixel.a;
          if (da === 0) {
            if (dr >= -2 && dr <= 1 && dg >= -2 && dg <= 1 && db >= -2 && db <= 1) {
              this.writeU8(64 | dr + 2 << 4 | dg + 2 << 2 | db + 2);
            } else if (dg >= -32 && dg <= 31) {
              const dr_dg = dr - dg;
              const db_dg = db - dg;
              if (dr_dg >= -8 && dr_dg <= 7 && db_dg >= -8 && db_dg <= 7) {
                this.writeU8(128 | dg + 32);
                this.writeU8(dr_dg + 8 << 4 | db_dg + 8);
              } else {
                this.writeU8(254);
                this.writeU8(c.r);
                this.writeU8(c.g);
                this.writeU8(c.b);
              }
            } else {
              this.writeU8(254);
              this.writeU8(c.r);
              this.writeU8(c.g);
              this.writeU8(c.b);
            }
          } else {
            this.writeU8(255);
            this.writeU8(c.r);
            this.writeU8(c.g);
            this.writeU8(c.b);
            this.writeU8(c.a);
          }
        }
        this.rgbIndex[idx] = c;
        this.prevPixel = c;
      }
      this.writeEndMarker();
    };
    if (this.compressionEnabled) {
      this.startFrameData();
      encodeRgbKeyframeData();
      this.finishFrameData(QOV_CHUNK_KEYFRAME, 0, timestamp);
    } else {
      const headerPos = this.buffer.getSize();
      this.writeU8(QOV_CHUNK_KEYFRAME);
      this.writeU8(0);
      this.writeU32(0);
      this.writeU32(timestamp);
      const dataStart = this.buffer.getSize();
      encodeRgbKeyframeData();
      const chunkSize = this.buffer.getSize() - dataStart;
      this.buffer.setByte(headerPos + 2, chunkSize >> 24 & 255);
      this.buffer.setByte(headerPos + 3, chunkSize >> 16 & 255);
      this.buffer.setByte(headerPos + 4, chunkSize >> 8 & 255);
      this.buffer.setByte(headerPos + 5, chunkSize & 255);
    }
    this.prevFrame = quantizedFrame || new Uint8ClampedArray(pixels);
  }
  encodePFrame(pixels, timestamp) {
    if (this.isYuvMode) {
      this.encodeYuvPFrame(pixels, timestamp);
      return;
    }
    if (!this.prevFrame) {
      this.encodeKeyframe(pixels, timestamp);
      return;
    }
    this.frameCount++;
    const pixelCount = this.header.width * this.header.height;
    const temporalThresh = this.lossyMode && this.lossyParams ? this.lossyParams.temporalThresh : 0;
    let mv = null;
    let refFrame = this.prevFrame;
    if (this.motionEnabled && refFrame) {
      const currLuma = new Uint8Array(pixelCount);
      const prevLuma = new Uint8Array(pixelCount);
      for (let i = 0; i < pixelCount; i++) {
        const o = i * 4;
        currLuma[i] = (pixels[o] * 299 + pixels[o + 1] * 587 + pixels[o + 2] * 114) / 1e3 | 0;
        prevLuma[i] = (refFrame[o] * 299 + refFrame[o + 1] * 587 + refFrame[o + 2] * 114) / 1e3 | 0;
      }
      mv = estimateMotion(currLuma, prevLuma, this.header.width, this.header.height, {
        sadSkipThreshold: temporalThresh > 0 ? temporalThresh * 5 : 0,
        useDiamond: this.lossyMode,
        minMovedBlocks: Math.max(4, Math.ceil(5e-3 * Math.ceil(this.header.width / 16) * Math.ceil(this.header.height / 16))),
        halfPel: false
        // half-pel is YUV-mode only (spec v3.6 §5.2)
      });
      if (mv) {
        const comp = new Uint8ClampedArray(refFrame.length);
        compensateFrame(refFrame, this.header.width, this.header.height, mv, comp);
        refFrame = comp;
      }
    }
    const motionFlag = mv ? QOV_CHUNK_FLAG_MOTION : 0;
    const quantizedFrame = this.lossyMode ? new Uint8ClampedArray(pixels.length) : null;
    const encodeRgbPFrameData = () => {
      let skip = 0;
      if (mv) writeMvBlock(mv, (v) => this.writeU8(v), (v) => this.writeU16(v));
      for (let px = 0; px < pixelCount; px++) {
        const offset = px * 4;
        const c = this.quantizePixel({
          r: pixels[offset],
          g: pixels[offset + 1],
          b: pixels[offset + 2],
          a: pixels[offset + 3]
        });
        const ref = {
          r: refFrame[offset],
          g: refFrame[offset + 1],
          b: refFrame[offset + 2],
          a: refFrame[offset + 3]
        };
        const isSimilar = temporalThresh > 0 ? this.pixelsAreSimilar(c, ref, temporalThresh) : c.r === ref.r && c.g === ref.g && c.b === ref.b && c.a === ref.a;
        if (isSimilar) {
          if (quantizedFrame) {
            quantizedFrame[offset] = ref.r;
            quantizedFrame[offset + 1] = ref.g;
            quantizedFrame[offset + 2] = ref.b;
            quantizedFrame[offset + 3] = ref.a;
          }
          skip++;
          if (skip === 62 || px === pixelCount - 1) {
            this.writeU8(192 | skip - 1);
            skip = 0;
          }
          continue;
        }
        if (quantizedFrame) {
          quantizedFrame[offset] = c.r;
          quantizedFrame[offset + 1] = c.g;
          quantizedFrame[offset + 2] = c.b;
          quantizedFrame[offset + 3] = c.a;
        }
        if (skip > 0) {
          if (skip <= 62) {
            this.writeU8(192 | skip - 1);
          } else {
            this.writeU8(0);
            this.writeU16(skip);
          }
          skip = 0;
        }
        const dr = c.r - ref.r;
        const dg = c.g - ref.g;
        const db = c.b - ref.b;
        const da = c.a - ref.a;
        if (da === 0 && dr >= -2 && dr <= 1 && dg >= -2 && dg <= 1 && db >= -2 && db <= 1) {
          this.writeU8(64 | dr + 2 << 4 | dg + 2 << 2 | db + 2);
        } else if (da === 0 && dg >= -32 && dg <= 31) {
          const dr_dg = dr - dg;
          const db_dg = db - dg;
          if (dr_dg >= -8 && dr_dg <= 7 && db_dg >= -8 && db_dg <= 7) {
            this.writeU8(128 | dg + 32);
            this.writeU8(dr_dg + 8 << 4 | db_dg + 8);
          } else {
            this.writeU8(254);
            this.writeU8(c.r);
            this.writeU8(c.g);
            this.writeU8(c.b);
          }
        } else if (da === 0) {
          this.writeU8(254);
          this.writeU8(c.r);
          this.writeU8(c.g);
          this.writeU8(c.b);
        } else {
          this.writeU8(255);
          this.writeU8(c.r);
          this.writeU8(c.g);
          this.writeU8(c.b);
          this.writeU8(c.a);
        }
        const idx = this.colorHash(c);
        this.rgbIndex[idx] = c;
      }
      this.writeEndMarker();
    };
    if (this.compressionEnabled) {
      this.startFrameData();
      encodeRgbPFrameData();
      this.finishFrameData(QOV_CHUNK_PFRAME, motionFlag, timestamp);
    } else {
      const headerPos = this.buffer.getSize();
      this.writeU8(QOV_CHUNK_PFRAME);
      this.writeU8(motionFlag);
      this.writeU32(0);
      this.writeU32(timestamp);
      const dataStart = this.buffer.getSize();
      encodeRgbPFrameData();
      const chunkSize = this.buffer.getSize() - dataStart;
      this.buffer.setByte(headerPos + 2, chunkSize >> 24 & 255);
      this.buffer.setByte(headerPos + 3, chunkSize >> 16 & 255);
      this.buffer.setByte(headerPos + 4, chunkSize >> 8 & 255);
      this.buffer.setByte(headerPos + 5, chunkSize & 255);
    }
    this.prevFrame = quantizedFrame || new Uint8ClampedArray(pixels);
  }
  writeIndex() {
    if (!(this.header.flags & QOV_FLAG_HAS_INDEX) || this.keyframes.length === 0) {
      return;
    }
    this.writeU8(QOV_CHUNK_INDEX);
    this.writeU8(0);
    const size = 4 + this.keyframes.length * 16;
    this.writeU32(size);
    this.writeU32(0);
    this.writeU32(this.keyframes.length);
    for (const kf of this.keyframes) {
      this.writeU32(kf.frameNumber);
      this.writeU32(0);
      this.writeU32(kf.offset);
      this.writeU32(kf.timestamp);
    }
  }
  writeEnd() {
    this.writeU8(QOV_CHUNK_END);
    this.writeU8(0);
    this.writeU32(0);
    this.writeU32(0);
    this.writeEndMarker();
  }
  finish() {
    this.writeIndex();
    this.writeEnd();
    this.buffer.setByte(14, this.frameCount >> 24 & 255);
    this.buffer.setByte(15, this.frameCount >> 16 & 255);
    this.buffer.setByte(16, this.frameCount >> 8 & 255);
    this.buffer.setByte(17, this.frameCount & 255);
    return this.buffer.toUint8Array();
  }
  getFrameCount() {
    return this.frameCount;
  }
  // Alternate-codec passthrough (spec §5.3): payload is one Opus packet.
  // No QOA state involved; usable even when the header has no audio.
  encodeAudioOpus(packet, timestamp) {
    const start = this.buffer.getSize();
    this.buffer.writeByte(QOV_CHUNK_AUDIO);
    this.buffer.writeByte(QOV_CHUNK_AUDIO_FLAG_OPUS);
    this.buffer.writeU32(packet.length);
    this.buffer.writeU32(timestamp);
    for (let i = 0; i < packet.length; i++) {
      this.buffer.writeByte(packet[i]);
    }
    this.emitChunk(start);
  }
  encodeAudio(samples, timestamp) {
    if (!this.qoaEncoder) {
      console.warn("Audio encoding requested but not initialized (channels/rate=0)");
      return;
    }
    const encodedData = this.qoaEncoder.encodeFrame(samples);
    const chunkStart = this.buffer.getSize();
    const chunkType = QOV_CHUNK_AUDIO;
    const chunkSize = encodedData.length;
    const chunkFlags = 0;
    this.buffer.writeByte(chunkType);
    this.buffer.writeByte(chunkFlags);
    this.buffer.writeU32(chunkSize);
    this.buffer.writeU32(timestamp);
    for (let i = 0; i < encodedData.length; i++) {
      this.buffer.writeByte(encodedData[i]);
    }
    this.emitChunk(chunkStart);
  }
};

// ../qov/src/qov-streaming.ts
var QOVP_MAGIC = 1364153936;
var QOVP_VERSION = 2;
var QOVP_HEADER_SIZE = 20;
var QOV_S_MAX_PACKET = 1200;
var QOV_S_MAX_FRAGMENT = QOV_S_MAX_PACKET - QOVP_HEADER_SIZE;
function writePacketHeader(buf, f) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setUint32(0, QOVP_MAGIC);
  buf[4] = QOVP_VERSION;
  buf[5] = f.packetType;
  dv.setUint32(6, f.seq);
  dv.setUint32(10, f.frameId);
  dv.setUint16(14, f.fragmentId);
  dv.setUint16(16, f.fragmentCount);
  dv.setUint16(18, f.payloadSize);
}
function parsePacketHeader(bytes) {
  if (bytes.length < QOVP_HEADER_SIZE) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0) !== QOVP_MAGIC) return null;
  if (bytes[4] !== QOVP_VERSION) return null;
  return {
    packetType: bytes[5],
    seq: dv.getUint32(6),
    frameId: dv.getUint32(10),
    fragmentId: dv.getUint16(14),
    fragmentCount: dv.getUint16(16),
    payloadSize: dv.getUint16(18)
  };
}
var QovStreamSender = class {
  onPacket;
  fecGroupSize;
  replayCapacity;
  outgoingFilter;
  audioBatching;
  // v2.1 audio batch accumulation: complete AUDIO chunks waiting to share
  // a datagram ([u16 len][chunk] entries). Flushed full, on any video
  // chunk, or by flushAudioBatch().
  batchBody = [];
  batchBytes = 0;
  batchChunks = 0;
  replay = /* @__PURE__ */ new Map();
  replayOrder = [];
  seq = 0;
  frameId = 0;
  sentPackets = 0;
  retransmits = 0;
  audioBatchPackets = 0;
  audioBatchedChunks = 0;
  constructor(onPacket, opts = {}) {
    this.onPacket = onPacket;
    this.fecGroupSize = opts.fecGroupSize ?? 4;
    this.replayCapacity = opts.replayCapacity ?? 1024;
    this.outgoingFilter = opts.outgoingFilter;
    this.audioBatching = opts.audioBatching ?? true;
  }
  setFecGroupSize(k) {
    this.fecGroupSize = k;
  }
  getFecGroupSize() {
    return this.fecGroupSize;
  }
  // Spec section 3 sender: one QOV chunk -> fragments with a shared
  // frame_id, seq incrementing across all packets; XOR parity per full
  // same-frame group (spec section 5.2).
  // v2.1: audio chunks accumulate into one AudioBatch packet instead —
  // flushed when full, before any video chunk (so batch frame_ids stay
  // below the video's, preserving in-order delivery), or via
  // flushAudioBatch().
  sendChunk(chunk, isAudio) {
    if (isAudio && this.audioBatching) {
      const entry = 2 + chunk.length;
      if (this.batchBytes > 0 && this.batchBytes + entry > QOV_S_MAX_FRAGMENT) this.flushAudioBatch();
      this.batchBody.push(new Uint8Array([chunk.length >> 8, chunk.length & 255]));
      this.batchBody.push(chunk);
      this.batchBytes += entry;
      this.batchChunks++;
      if (this.batchBytes >= QOV_S_MAX_FRAGMENT) this.flushAudioBatch();
      return;
    }
    if (!isAudio) this.flushAudioBatch();
    this.frameId++;
    const fragCount = Math.max(1, Math.ceil(chunk.length / QOV_S_MAX_FRAGMENT));
    const type = isAudio ? 1 /* Audio */ : 0 /* Video */;
    const packets = [];
    const seqs = [];
    for (let i = 0; i < fragCount; i++) {
      const offset = i * QOV_S_MAX_FRAGMENT;
      const size = Math.min(QOV_S_MAX_FRAGMENT, chunk.length - offset);
      const packet = new Uint8Array(QOVP_HEADER_SIZE + size);
      const seq = ++this.seq;
      writePacketHeader(packet, {
        packetType: type,
        seq,
        frameId: this.frameId,
        fragmentId: i,
        fragmentCount: fragCount,
        payloadSize: size
      });
      packet.set(chunk.subarray(offset, offset + size), QOVP_HEADER_SIZE);
      packets.push(packet);
      seqs.push(seq);
      this.remember(seq, packet);
    }
    for (let i = 0; i < packets.length; i++) this.transmit(packets[i], seqs[i], this.frameId, type);
    const k = this.fecGroupSize;
    if (!isAudio && (k === 3 || k === 4)) {
      for (let g = 0; g + k <= packets.length; g += k) {
        let bodyLen = 0;
        for (let i = g; i < g + k; i++) bodyLen = Math.max(bodyLen, packets[i].length);
        const parityBody = new Uint8Array(bodyLen);
        for (let i = g; i < g + k; i++) {
          const p = packets[i];
          for (let b = 0; b < p.length; b++) parityBody[b] ^= p[b];
        }
        const parity = new Uint8Array(QOVP_HEADER_SIZE + bodyLen);
        writePacketHeader(parity, {
          packetType: 2 /* Fec */,
          seq: seqs[g],
          frameId: this.frameId,
          fragmentId: 0,
          fragmentCount: k,
          payloadSize: bodyLen
        });
        parity.set(parityBody, QOVP_HEADER_SIZE);
        this.transmit(parity, seqs[g], this.frameId, 2 /* Fec */);
      }
    }
  }
  // v2.1 (spec section 3.1): emit accumulated audio chunks as ONE packet —
  // one seq, one frame_id, fragmentCount=1. No FEC parity on batches:
  // audio tolerates loss as gaps, and NACK retransmits the batch whole.
  flushAudioBatch() {
    if (this.batchBytes === 0) return;
    const body = new Uint8Array(this.batchBytes);
    let off = 0;
    for (const piece of this.batchBody) {
      body.set(piece, off);
      off += piece.length;
    }
    this.batchBody = [];
    this.batchBytes = 0;
    const chunkCount = this.batchChunks;
    this.batchChunks = 0;
    this.frameId++;
    const packet = new Uint8Array(QOVP_HEADER_SIZE + body.length);
    const seq = ++this.seq;
    writePacketHeader(packet, {
      packetType: 3 /* AudioBatch */,
      seq,
      frameId: this.frameId,
      fragmentId: 0,
      fragmentCount: 1,
      payloadSize: body.length
    });
    packet.set(body, QOVP_HEADER_SIZE);
    this.remember(seq, packet);
    this.transmit(packet, seq, this.frameId, 3 /* AudioBatch */);
    this.audioBatchPackets++;
    this.audioBatchedChunks += chunkCount;
  }
  // Spec section 5.1: retransmit datagrams still inside the replay window.
  handleNack(line) {
    for (const tok of line.split(/\s+/)) {
      if (!tok.startsWith("seq=")) continue;
      const range = tok.slice(4);
      const dash = range.indexOf("-");
      let from, to;
      if (dash > 0) {
        from = parseInt(range.slice(0, dash), 10);
        to = parseInt(range.slice(dash + 1), 10);
        if (!(to >= from && to - from <= 1024)) continue;
      } else {
        from = to = parseInt(range, 10);
      }
      for (let s = from; s <= to; s++) {
        const packet = this.replay.get(s);
        if (!packet) continue;
        const header = parsePacketHeader(packet);
        this.transmit(packet, header.seq, header.frameId, header.packetType);
        this.retransmits++;
      }
    }
  }
  transmit(packet, seq, frameId, type) {
    if (this.outgoingFilter && !this.outgoingFilter(seq, frameId, type)) return;
    this.sentPackets++;
    this.onPacket(packet);
  }
  remember(seq, packet) {
    if (this.replay.has(seq)) return;
    this.replay.set(seq, packet);
    this.replayOrder.push(seq);
    while (this.replayOrder.length > this.replayCapacity)
      this.replay.delete(this.replayOrder.shift());
  }
};

// ../protocol/src/line.ts
var ControlLineFormatError = class extends Error {
};
function parseControlLine(text) {
  const tokens = text.split(" ").filter((t) => t.length > 0);
  if (tokens.length === 0) throw new ControlLineFormatError("empty control line");
  const verb = tokens[0];
  if (!isVerbToken(verb)) throw new ControlLineFormatError(`invalid verb token '${verb}'`);
  const positional = [];
  const args = {};
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i];
    const eq = token.indexOf("=");
    if (eq < 0) {
      positional.push(token);
      continue;
    }
    const key = token.slice(0, eq);
    const value = token.slice(eq + 1);
    if (key.length === 0) throw new ControlLineFormatError(`empty k=v key in '${token}'`);
    if (key in args) throw new ControlLineFormatError(`duplicate key '${key}'`);
    args[key] = value;
  }
  return { verb, positional, args };
}
function isVerbToken(token) {
  return /^[A-Z0-9_]+$/.test(token);
}
function fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}
var Verbs = {
  join(room, name, token) {
    let line = `JOIN ${room}`;
    if (name) line += ` name=${encodeURIComponent(name)}`;
    if (token) line += ` token=${token}`;
    return line;
  },
  auth(token) {
    return `AUTH ${token}`;
  },
  /** Claim an invite (or the bootstrap token) into an account; the optional
   * discriminator lets the client reroll pre-commit — taken pairs ERR and do
   * not burn the invite. */
  claim(invite, name, room, discrim) {
    let line = `CLAIM invite=${invite} name=${encodeURIComponent(name)} room=${encodeURIComponent(room)}`;
    if (discrim !== void 0) line += ` discrim=${discrim}`;
    return line;
  },
  inviteMint(room, uses, expiresMs) {
    let line = `INVITE_MINT room=${encodeURIComponent(room)} uses=${uses}`;
    if (expiresMs !== void 0) line += ` expires_ms=${expiresMs}`;
    return line;
  },
  inviteList() {
    return "INVITE_LIST";
  },
  inviteRevoke(token) {
    return `INVITE_REVOKE token=${token}`;
  },
  /** Revokes a session server-side (token possession authorizes it). */
  sessionRevoke(token) {
    return `SESSION_REVOKE token=${token}`;
  },
  /** Channel registry (channel-lifecycle_20260929). kind is advisory
   * text|voice; category references use the category NAME; topic= (empty)
   * clears the topic and category= (empty) uncategorizes. */
  channels() {
    return "CHANNELS";
  },
  channelCreate(name, kind, opts) {
    let line = `CHANNEL_CREATE name=${encodeURIComponent(name)} kind=${kind}`;
    if (opts?.topic !== void 0) line += ` topic=${encodeURIComponent(opts.topic)}`;
    if (opts?.category !== void 0) line += ` category=${encodeURIComponent(opts.category)}`;
    return line;
  },
  channelUpdate(name, opts) {
    let line = `CHANNEL_UPDATE name=${encodeURIComponent(name)}`;
    if (opts?.newName !== void 0) line += ` new_name=${encodeURIComponent(opts.newName)}`;
    if (opts?.topic !== void 0) line += ` topic=${encodeURIComponent(opts.topic)}`;
    if (opts?.kind !== void 0) line += ` kind=${opts.kind}`;
    if (opts?.pos !== void 0) line += ` pos=${opts.pos}`;
    if (opts?.category !== void 0) line += ` category=${encodeURIComponent(opts.category)}`;
    if (opts?.anonymous !== void 0) line += ` anonymous=${opts.anonymous ? 1 : 0}`;
    if (opts?.discoverable !== void 0) line += ` discoverable=${opts.discoverable ? 1 : 0}`;
    return line;
  },
  channelArchive(name) {
    return `CHANNEL_ARCHIVE name=${encodeURIComponent(name)}`;
  },
  channelUnarchive(name) {
    return `CHANNEL_UNARCHIVE name=${encodeURIComponent(name)}`;
  },
  categoryCreate(name) {
    return `CATEGORY_CREATE name=${encodeURIComponent(name)}`;
  },
  categoryUpdate(name, opts) {
    let line = `CATEGORY_UPDATE name=${encodeURIComponent(name)}`;
    if (opts?.newName !== void 0) line += ` new_name=${encodeURIComponent(opts.newName)}`;
    if (opts?.pos !== void 0) line += ` pos=${opts.pos}`;
    return line;
  },
  categoryDelete(name) {
    return `CATEGORY_DELETE name=${encodeURIComponent(name)}`;
  },
  /** Leaves the current room in place (standing membership is unchanged);
   * the connection may JOIN another channel without reconnecting. */
  leave() {
    return "LEAVE";
  },
  /** Admin: the moderation audit trail (moderation-completion_20260930),
   * filtered and newest-first; AUDIT count + AUDIT_ROW entries. */
  audit(opts) {
    let line = "AUDIT";
    if (opts?.actor !== void 0) line += ` actor=${opts.actor}`;
    if (opts?.room !== void 0) line += ` room=${encodeURIComponent(opts.room)}`;
    if (opts?.action !== void 0) line += ` action=${encodeURIComponent(opts.action)}`;
    if (opts?.limit !== void 0) line += ` limit=${opts.limit}`;
    return line;
  },
  /** Moderator+: bulk hard-delete the channel's newest messages
   * (optionally one user's); PURGED carries the count. */
  purge(room, opts) {
    let line = `PURGE room=${encodeURIComponent(room)}`;
    if (opts?.user !== void 0) line += ` user=${opts.user}`;
    if (opts?.last !== void 0) line += ` last=${opts.last}`;
    return line;
  },
  /** Owner/admin: disable an account server-wide (sessions revoked, live
   * sockets kicked). Strictly-above-target; owner untouchable. */
  accountDisable(userId, reason) {
    let line = `ACCOUNT_DISABLE user=${userId}`;
    if (reason !== void 0) line += ` reason=${encodeURIComponent(reason)}`;
    return line;
  },
  accountEnable(userId) {
    return `ACCOUNT_ENABLE user=${userId}`;
  },
  /** Admin: mint a bot account (bot-api_20260924); the BOT reply carries
   * the bot_ token exactly once. */
  botMint(name, room) {
    return `BOT_MINT name=${encodeURIComponent(name)} room=${encodeURIComponent(room)}`;
  },
  /** Admin: list every bot (BOTS header + BOT_ROW entries). */
  botList() {
    return "BOT_LIST";
  },
  /** Admin: revoke a bot's token (the account row stays). */
  botRevoke(id) {
    return `BOT_REVOKE id=${id}`;
  },
  /** Moderation verbs (moderation-core_20260929). user= carries an account
   * id, or a room-member NAME for anonymous kicks; optional args are
   * omitted when undefined (inviteMint expires_ms precedent). */
  kick(room, user) {
    return `KICK room=${encodeURIComponent(room)} user=${user}`;
  },
  ban(room, user, opts) {
    let line = `BAN room=${encodeURIComponent(room)} user=${user}`;
    if (opts?.expiresMs !== void 0) line += ` expires_ms=${opts.expiresMs}`;
    if (opts?.reason !== void 0) line += ` reason=${encodeURIComponent(opts.reason)}`;
    return line;
  },
  unban(room, user) {
    return `UNBAN room=${encodeURIComponent(room)} user=${user}`;
  },
  mute(room, user, expiresMs) {
    return expiresMs !== void 0 ? `MUTE room=${encodeURIComponent(room)} user=${user} expires_ms=${expiresMs}` : `MUTE room=${encodeURIComponent(room)} user=${user}`;
  },
  unmute(room, user) {
    return `UNMUTE room=${encodeURIComponent(room)} user=${user}`;
  },
  msgDel(messageId) {
    return `MSGDEL msg=${messageId}`;
  },
  banList(room) {
    return `BANLIST room=${encodeURIComponent(room)}`;
  },
  /** Owner-only role grant; the ROLE line is the direct reply. */
  roleSet(userId, role) {
    return `ROLE_SET user=${userId} role=${role}`;
  },
  publish(sid, media, rung, kind) {
    let line = `PUBLISH ${sid} ${media}`;
    if (rung !== void 0) line += ` rung=${rung}`;
    if (kind !== void 0) line += ` kind=${kind}`;
    return line;
  },
  unpublish(sid) {
    return `UNPUBLISH ${sid}`;
  },
  subscribe(sid, rung = "auto") {
    return rung === "auto" ? `SUBSCRIBE ${sid} rung=auto` : `SUBSCRIBE ${sid} rung=${rung}`;
  },
  unsubscribe(sid) {
    return `UNSUBSCRIBE ${sid}`;
  },
  keyframe(sid, frameId) {
    return `KEYFRAME sid=${sid} frame_id=${frameId}`;
  },
  keyframeReq(sid) {
    return `KEYFRAMEREQ sid=${sid}`;
  },
  config(sid, base64) {
    return `CONFIG sid=${sid} data=${base64}`;
  },
  /** Admin: start recording a published sid (m4-vod-selfhost_20260922). */
  recordStart(sid) {
    return `RECORD_START sid=${sid}`;
  },
  /** Admin: stop a recording (auto-finalizes on unpublish/disconnect). */
  recordStop(sid) {
    return `RECORD_STOP sid=${sid}`;
  },
  /** Member-visible listing of a room's recordings. */
  recordings(room) {
    return `RECORDINGS room=${encodeURIComponent(room)}`;
  },
  /** Admin: open a room recording session (recording-mixing_20260924) —
   * every publishing sid is recorded into it. */
  sessionStart(room) {
    return `SESSION_START room=${encodeURIComponent(room)}`;
  },
  /** Admin: close the room's active session and finalize its tracks. */
  sessionStop(room) {
    return `SESSION_STOP room=${encodeURIComponent(room)}`;
  },
  /** Member-visible listing of a room's recording sessions. */
  sessions(room) {
    return `SESSIONS room=${encodeURIComponent(room)}`;
  },
  /** Watch-together (watch-together_20260924): presenter control lines. */
  watchStart(recId) {
    return `WATCH_START rec=${recId}`;
  },
  watchTs(posMs, playing) {
    return `WATCH_TS pos=${posMs} state=${playing ? "playing" : "paused"}`;
  },
  watchStop() {
    return "WATCH_STOP";
  },
  /** Presenter hands control to a room member (escaped name). */
  watchTake(escapedName) {
    return `WATCH_TAKE to=${escapedName}`;
  },
  /** Per-room full-text search (message-search_20260923); limit is
   * optional (server default 20, clamp 50). */
  search(room, q, limit) {
    const base = `SEARCH room=${encodeURIComponent(room)} q=${encodeURIComponent(q)}`;
    return limit === void 0 ? base : `${base} limit=${limit}`;
  },
  /** Page-before history (history-pagination_20261005); limit optional
   * (server default 50, clamp 100). The reply is OK, then MSG lines in the
   * backfill's shape/order, then a HISTORY_DONE terminator. */
  history(room, before, limit) {
    const base = `HISTORY room=${encodeURIComponent(room)} before=${before}`;
    return limit === void 0 ? base : `${base} limit=${limit}`;
  },
  /** Server-wide roster request (presence-status_20261005); doubles as a
   * live-transition subscription for the session. */
  roster() {
    return "ROSTER";
  },
  rosterSet(state) {
    return `ROSTER_SET state=${state}`;
  },
  /** Per-channel permissions (channel-permissions_20260923): read a
   * room's action thresholds (member-visible). */
  settings(room) {
    return `SETTINGS room=${encodeURIComponent(room)}`;
  },
  /** Change a room's thresholds (effective room admin gated). */
  /** slowmode_s is additive + optional (moderation-core_20260929):
   * absent = keep the stored value, so old clients never reset it. */
  settingsSet(room, post, voice, slowmodeS) {
    let line = `SETTINGS_SET room=${encodeURIComponent(room)} post=${post} voice=${voice}`;
    if (slowmodeS !== void 0) line += ` slowmode_s=${slowmodeS}`;
    return line;
  },
  /** Grant a per-room role (effective room admin gated); role
   * 'member' clears the grant. */
  roomRole(room, user, role) {
    return `ROOM_ROLE room=${encodeURIComponent(room)} user=${user} role=${role}`;
  },
  /** List a room's granted roles (member-visible). */
  roomRoles(room) {
    return `ROOM_ROLES room=${encodeURIComponent(room)}`;
  },
  report(sid, loss, rttUs, bufMs) {
    return `REPORT sid=${sid} loss=${fmt(loss)} rtt=${rttUs} buf=${fmt(bufMs)}`;
  },
  msg(text) {
    return `MSG text=${encodeURIComponent(text)}`;
  },
  /** Edits a message (message-editing_20261005) — author-only on the
   * wire; the server refuses empty edits (removal is MSGDEL's job). */
  msgEdit(room, msg, text) {
    return `MSGEDIT room=${encodeURIComponent(room)} msg=${msg} text=${encodeURIComponent(text)}`;
  },
  /** Composition signal (typing-indicators_20261005): ephemeral, live
   * only — the server buckets to ≈1 relay per 2s per session. */
  typing(room) {
    return `TYPING room=${encodeURIComponent(room)}`;
  },
  react(room, msg, emoji) {
    return `REACT room=${encodeURIComponent(room)} msg=${msg} emoji=${encodeURIComponent(emoji)}`;
  },
  unreact(room, msg, emoji) {
    return `UNREACT room=${encodeURIComponent(room)} msg=${msg} emoji=${encodeURIComponent(emoji)}`;
  },
  presence(muted, deafened) {
    return `PRESENCE muted=${muted} deafened=${deafened}`;
  },
  speaking(on) {
    return `SPEAKING state=${on ? "on" : "off"}`;
  },
  token(room) {
    return `TOKEN room=${encodeURIComponent(room)}`;
  },
  bye() {
    return "BYE";
  },
  ping() {
    return "PING";
  }
};
function parseServerLine(line) {
  const parsed = parseControlLine(line);
  switch (parsed.verb) {
    case "OK":
      return { kind: "ok" };
    case "ERR":
      return { kind: "err", reason: decodeArg(parsed.args["reason"]) };
    case "JOINED":
    case "LEFT": {
      const userRaw = parsed.args["user"];
      const user = userRaw !== void 0 ? Number(userRaw) : void 0;
      const discrim = parsed.args["discrim"];
      const name = decodeArg(parsed.args["name"] ?? "");
      const bot = parsed.args["bot"] === "1" || void 0;
      return parsed.verb === "JOINED" ? { kind: "joined", name, user, discrim, bot } : { kind: "left", name, user, discrim };
    }
    case "MSG": {
      const from = decodeArg(parsed.args["from"] ?? "");
      const tsMs = Number(parsed.args["ts"] ?? "0");
      const text = decodeArg(parsed.args["text"] ?? "");
      const userRaw = parsed.args["user"];
      const user = userRaw !== void 0 ? Number(userRaw) : void 0;
      const idRaw = parsed.args["id"];
      const id = idRaw !== void 0 ? Number(idRaw) : void 0;
      const deleted = parsed.args["deleted"] === "1" || void 0;
      const editedRaw = parsed.args["edited_ms"];
      const editedMs = editedRaw !== void 0 && editedRaw !== "" ? Number(editedRaw) : void 0;
      return { kind: "msg", from, tsMs, text, user, id, deleted, editedMs };
    }
    case "TYPING": {
      const room = decodeArg(parsed.args["room"] ?? "");
      const userRaw = parsed.args["user"];
      const user = userRaw !== void 0 ? Number(userRaw) : void 0;
      const name = decodeArg(parsed.args["name"] ?? "");
      return { kind: "typing", room, user, name };
    }
    case "MSGEDITED": {
      const msg = Number(parsed.args["msg"] ?? "0");
      const user = Number(parsed.args["user"] ?? "0");
      const name = decodeArg(parsed.args["name"] ?? "");
      const text = decodeArg(parsed.args["text"] ?? "");
      const editedMs = Number(parsed.args["edited_ms"] ?? "0");
      return { kind: "msgEdited", msg, user, name, text, editedMs };
    }
    case "ACTIVITY":
      return {
        kind: "activity",
        room: decodeArg(parsed.args["room"] ?? ""),
        user: parsed.args["user"] !== void 0 ? Number(parsed.args["user"]) : void 0,
        name: decodeArg(parsed.args["name"] ?? ""),
        mentioned: parsed.args["mentioned"] === "1"
      };
    case "ROSTER":
      return { kind: "rosterCount", count: Number(parsed.args["count"] ?? "0") };
    case "ROSTER_ROW":
      return {
        kind: "rosterRow",
        user: Number(parsed.args["user"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        state: parsed.args["state"] ?? "online",
        bot: parsed.args["bot"] === "1" || void 0
      };
    case "HISTORY_DONE":
      return {
        kind: "historyDone",
        room: decodeArg(parsed.args["room"] ?? ""),
        count: Number(parsed.args["count"] ?? "0"),
        remaining: parsed.args["remaining"] === "1"
      };
    case "CLAIMED":
    case "IDENT": {
      const user = Number(parsed.args["user"] ?? "0");
      const name = decodeArg(parsed.args["name"] ?? "");
      const discrim = parsed.args["discrim"] ?? "";
      const role = parsed.args["role"] ?? "member";
      if (parsed.verb === "CLAIMED")
        return { kind: "claimed", user, name, discrim, role, session: parsed.args["session"] ?? "" };
      return { kind: "ident", user, name, discrim, role };
    }
    case "BOT":
      return {
        kind: "bot",
        id: Number(parsed.args["id"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        discrim: parsed.args["discrim"] ?? "",
        room: decodeArg(parsed.args["room"] ?? ""),
        token: parsed.args["token"] ?? ""
      };
    case "BOTS":
      return { kind: "bots", count: Number(parsed.args["count"] ?? "0") };
    case "BOT_ROW":
      return {
        kind: "botRow",
        id: Number(parsed.args["id"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        room: decodeArg(parsed.args["room"] ?? ""),
        createdMs: Number(parsed.args["created_ms"] ?? "0"),
        revoked: parsed.args["revoked"] === "true"
      };
    case "INVITES":
      return { kind: "invites", count: Number(parsed.args["count"] ?? "0") };
    case "INVITE": {
      const expiresRaw = parsed.args["expires_ms"];
      return {
        kind: "invite",
        token: parsed.args["token"] ?? "",
        room: decodeArg(parsed.args["room"] ?? ""),
        maxUses: Number(parsed.args["max_uses"] ?? "0"),
        uses: Number(parsed.args["uses"] ?? "0"),
        expiresMs: expiresRaw !== void 0 ? Number(expiresRaw) : null,
        revoked: parsed.args["revoked"] === "true"
      };
    }
    case "MEMBERS": {
      const raw = parsed.args["names"] ?? "";
      const names = raw.length === 0 ? [] : raw.split(",").map(decodeArg);
      return { kind: "members", names };
    }
    case "CHANNELS":
      return { kind: "channels", count: Number(parsed.args["count"] ?? "0") };
    case "CHANNEL_ROW":
    case "CHANNEL": {
      const ev = {
        kind: parsed.verb === "CHANNEL" ? "channel" : "channelRow",
        name: decodeArg(parsed.args["name"] ?? ""),
        chanKind: parsed.args["kind"] ?? "text",
        topic: parsed.args["topic"] !== void 0 ? decodeArg(parsed.args["topic"]) : null,
        pos: Number(parsed.args["pos"] ?? "0"),
        category: parsed.args["category"] !== void 0 ? decodeArg(parsed.args["category"]) : null,
        catPos: Number(parsed.args["catpos"] ?? "-1"),
        anon: parsed.args["anon"] !== "0",
        disc: parsed.args["disc"] === "1",
        archived: parsed.args["archived"] === "1"
      };
      return parsed.verb === "CHANNEL" ? { ...ev, kind: "channel" } : { ...ev, kind: "channelRow" };
    }
    case "AUDIT":
      return { kind: "audit", count: Number(parsed.args["count"] ?? "0") };
    case "ACCOUNT":
      return {
        kind: "account",
        user: Number(parsed.args["user"] ?? "0"),
        disabled: parsed.args["disabled"] === "1"
      };
    case "AUDIT_ROW":
      return {
        kind: "auditRow",
        id: Number(parsed.args["id"] ?? "0"),
        actor: parsed.args["actor"] !== void 0 ? decodeArg(parsed.args["actor"]) : null,
        action: decodeArg(parsed.args["action"] ?? ""),
        room: parsed.args["room"] !== void 0 ? decodeArg(parsed.args["room"]) : null,
        target: parsed.args["target"] !== void 0 ? decodeArg(parsed.args["target"]) : null,
        detail: parsed.args["detail"] !== void 0 ? decodeArg(parsed.args["detail"]) : null,
        ok: parsed.args["ok"] !== "0",
        tsMs: Number(parsed.args["ts"] ?? "0")
      };
    case "PURGED":
      return {
        kind: "purged",
        room: decodeArg(parsed.args["room"] ?? ""),
        count: Number(parsed.args["count"] ?? "0"),
        by: decodeArg(parsed.args["by"] ?? "")
      };
    case "PUBS": {
      const raw = parsed.args["entries"] ?? "";
      const entries = raw.length === 0 ? [] : raw.split(",").map((entry) => {
        const parts = entry.split(":");
        const [name, sid, media] = parts;
        const rawRung = parts[3];
        const rung = rawRung !== void 0 && /^\d+$/.test(rawRung) ? Number(rawRung) : null;
        const rawKind = parts[4];
        const kind = rawKind === "screen" ? "screen" : null;
        return {
          name: decodeArg(name ?? ""),
          sid: Number(sid ?? "0"),
          media: media === "audio" ? "audio" : "video",
          rung,
          kind
        };
      });
      return { kind: "pubs", entries };
    }
    case "PRESENCE": {
      return {
        kind: "presence",
        name: decodeArg(parsed.args["name"] ?? ""),
        muted: parsed.args["muted"] === "true",
        deafened: parsed.args["deafened"] === "true"
      };
    }
    case "TOKEN":
      return { kind: "token", token: parsed.args["token"] ?? "" };
    case "KEYFRAME":
      return {
        kind: "keyframe",
        sid: Number(parsed.args["sid"] ?? "0"),
        frameId: Number(parsed.args["frame_id"] ?? "0")
      };
    case "CONFIG":
      return { kind: "config", sid: Number(parsed.args["sid"] ?? "0"), base64: parsed.args["data"] ?? "" };
    case "VIEWERS":
      return {
        kind: "viewers",
        sid: Number(parsed.args["sid"] ?? "0"),
        count: Number(parsed.args["count"] ?? "0")
      };
    case "PUBLISHED":
    case "UNPUBLISHED": {
      const media = parsed.args["media"] === "audio" ? "audio" : "video";
      const sid = Number(parsed.args["sid"] ?? "0");
      const name = decodeArg(parsed.args["name"] ?? "");
      const rawRung = parsed.args["rung"];
      const rung = rawRung !== void 0 && /^\d+$/.test(rawRung) ? Number(rawRung) : null;
      const pubKind = parsed.args["kind"] === "screen" ? "screen" : null;
      return parsed.verb === "PUBLISHED" ? { kind: "published", name, sid, media, rung, pubKind } : { kind: "unpublished", name, sid, media, rung, pubKind };
    }
    case "SPEAKING": {
      return {
        kind: "speaking",
        name: decodeArg(parsed.args["name"] ?? ""),
        speaking: parsed.args["state"] === "on"
      };
    }
    case "RECORDING":
      return {
        kind: "recording",
        rec: Number(parsed.args["rec"] ?? "0"),
        sid: Number(parsed.args["sid"] ?? "0"),
        state: parsed.args["state"] === "stopped" ? "stopped" : "started"
      };
    case "RECORDINGS":
      return { kind: "recordings", count: Number(parsed.args["count"] ?? "0") };
    case "RECORDING_ROW": {
      const endedRaw = parsed.args["ended_ms"];
      return {
        kind: "recordingRow",
        rec: Number(parsed.args["rec"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? ""),
        publisher: decodeArg(parsed.args["publisher"] ?? ""),
        startedMs: Number(parsed.args["started_ms"] ?? "0"),
        endedMs: endedRaw !== void 0 ? Number(endedRaw) : 0,
        sizeBytes: Number(parsed.args["size"] ?? "0"),
        state: parsed.args["state"] === "completed" ? "completed" : "recording",
        sess: Number(parsed.args["sess"] ?? "0")
      };
    }
    case "WATCH":
      return {
        kind: "watch",
        rec: Number(parsed.args["rec"] ?? "0"),
        posMs: Number(parsed.args["pos"] ?? "0"),
        state: parsed.args["state"] === "playing" ? "playing" : "paused",
        by: decodeArg(parsed.args["by"] ?? ""),
        atMs: Number(parsed.args["at"] ?? "0")
      };
    case "WATCH_TAKEN":
      return {
        kind: "watchTaken",
        by: decodeArg(parsed.args["by"] ?? ""),
        atMs: Number(parsed.args["at"] ?? "0")
      };
    case "WATCH_STOP":
      return { kind: "watchStop", rec: Number(parsed.args["rec"] ?? "0") };
    case "SESSION_STARTED":
      return {
        kind: "sessionStarted",
        sess: Number(parsed.args["sess"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? ""),
        recorded: Number(parsed.args["recorded"] ?? "0")
      };
    case "SESSION_STOPPED":
      return {
        kind: "sessionStopped",
        sess: Number(parsed.args["sess"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? "")
      };
    case "SESSION":
      return {
        kind: "session",
        sess: Number(parsed.args["sess"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? ""),
        state: parsed.args["state"] === "stopped" ? "stopped" : "started"
      };
    case "SESSIONS":
      return { kind: "sessions", count: Number(parsed.args["count"] ?? "0") };
    case "SESSION_ROW":
      return {
        kind: "sessionRow",
        sess: Number(parsed.args["sess"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? ""),
        startedMs: Number(parsed.args["started_ms"] ?? "0"),
        endedMs: Number(parsed.args["ended_ms"] ?? "0"),
        recordings: Number(parsed.args["recordings"] ?? "0"),
        state: parsed.args["state"] === "completed" ? "completed" : "recording"
      };
    case "CLIP":
      return {
        kind: "clip",
        clip: Number(parsed.args["clip"] ?? "0"),
        rec: Number(parsed.args["rec"] ?? "0"),
        state: parsed.args["state"] === "deleted" ? "deleted" : "minted"
      };
    case "SEARCHED":
      return { kind: "searched", count: Number(parsed.args["count"] ?? "0") };
    case "SEARCH_ROW":
      return {
        kind: "searchRow",
        msg: Number(parsed.args["msg"] ?? "0"),
        room: decodeArg(parsed.args["room"] ?? ""),
        from: decodeArg(parsed.args["from"] ?? ""),
        tsMs: Number(parsed.args["ts"] ?? "0"),
        text: decodeArg(parsed.args["text"] ?? "")
      };
    case "SETTINGS":
      return {
        kind: "settings",
        room: decodeArg(parsed.args["room"] ?? ""),
        postMin: parsed.args["post_min"] ?? "member",
        voiceMin: parsed.args["voice_min"] ?? "member",
        you: parsed.args["you"] ?? "member",
        slowModeS: Number(parsed.args["slowmode_s"] ?? "0")
      };
    case "ROOM_ROLE":
      return {
        kind: "roomRole",
        room: decodeArg(parsed.args["room"] ?? ""),
        user: Number(parsed.args["user"] ?? "0"),
        role: parsed.args["role"] ?? "member"
      };
    case "ROOM_ROLES":
      return { kind: "roomRoles", count: Number(parsed.args["count"] ?? "0") };
    case "ROOM_ROLE_ROW":
      return {
        kind: "roomRoleRow",
        user: Number(parsed.args["user"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        role: parsed.args["role"] ?? "member"
      };
    case "KICKED":
      return {
        kind: "kicked",
        room: decodeArg(parsed.args["room"] ?? ""),
        user: parsed.args["user"] ?? "",
        by: decodeArg(parsed.args["by"] ?? "")
      };
    case "BANS":
      return { kind: "bans", count: Number(parsed.args["count"] ?? "0") };
    case "BAN_ROW": {
      const rowExpires = parsed.args["expires_ms"];
      const rowReason = parsed.args["reason"];
      const rowCreated = parsed.args["created_by"];
      return {
        kind: "banRow",
        user: parsed.args["user"] ?? "",
        reason: rowReason !== void 0 ? decodeArg(rowReason) : null,
        expiresMs: rowExpires !== void 0 ? Number(rowExpires) : null,
        createdBy: rowCreated !== void 0 ? decodeArg(rowCreated) : null
      };
    }
    case "MSGDEL":
      return { kind: "msgdel", msg: Number(parsed.args["msg"] ?? "0") };
    case "REACTED":
      return {
        kind: "reacted",
        msg: Number(parsed.args["msg"] ?? "0"),
        user: Number(parsed.args["user"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        emoji: decodeArg(parsed.args["emoji"] ?? ""),
        count: Number(parsed.args["count"] ?? "0")
      };
    case "UNREACTED":
      return {
        kind: "unreacted",
        msg: Number(parsed.args["msg"] ?? "0"),
        user: Number(parsed.args["user"] ?? "0"),
        name: decodeArg(parsed.args["name"] ?? ""),
        emoji: decodeArg(parsed.args["emoji"] ?? ""),
        count: Number(parsed.args["count"] ?? "0")
      };
    case "REACTIONS": {
      const rawNames = parsed.args["names"] ?? "";
      const names = rawNames.length === 0 ? [] : rawNames.split(",").map(decodeArg);
      return {
        kind: "reactions",
        msg: Number(parsed.args["msg"] ?? "0"),
        emoji: decodeArg(parsed.args["emoji"] ?? ""),
        count: Number(parsed.args["count"] ?? "0"),
        names
      };
    }
    case "ROLE":
      return {
        kind: "role",
        user: Number(parsed.args["user"] ?? "0"),
        role: parsed.args["role"] ?? "member"
      };
    case "HOME":
      return {
        kind: "home",
        room: decodeArg(parsed.args["room"] ?? ""),
        node: parsed.args["node"] ?? ""
      };
    default:
      return { kind: "unknown", line };
  }
}
function decodeArg(value) {
  return decodeURIComponent(value);
}

// ../protocol/src/envelope.ts
var QOVP_HEADER_SIZE2 = 20;
var ENVELOPE_PREFIX_BYTES = 2;
function writeMediaEnvelope(sid, mediaType, qovpPacket) {
  if (qovpPacket.length < QOVP_HEADER_SIZE2)
    throw new Error("QOVP packet shorter than its header");
  const out = new Uint8Array(ENVELOPE_PREFIX_BYTES + qovpPacket.length);
  out[0] = sid;
  out[1] = mediaType;
  out.set(qovpPacket, ENVELOPE_PREFIX_BYTES);
  return out;
}

// ../protocol/src/connection.ts
var SfuConnection = class _SfuConnection {
  socket = null;
  options;
  pendingLines = [];
  lineWaiters = [];
  relocating = false;
  /** In-flight relocation, if a HOME arrived mid-handshake (clustering).
   * An interrupted connect() awaits this instead of racing the reconnect. */
  relocation = Promise.resolve();
  /** Direct replies only — handshake waits never match room broadcasts. */
  static REPLY_KINDS = /* @__PURE__ */ new Set(["ok", "err", "ident", "claimed"]);
  events = new SfuEvent(true);
  media = new SfuEvent();
  status = new SfuEvent();
  constructor(options) {
    this.options = options;
  }
  async connect() {
    this.status.emit("connecting");
    const socket = (this.options.socketFactory ?? ((url) => new WebSocket(url)))(this.options.url);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    const opened = new Promise((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("WebSocket connection failed"));
    });
    await opened;
    socket.onmessage = (ev) => {
      if (typeof ev.data !== "string") {
        this.media.emit(ev.data);
        return;
      }
      for (const line of ev.data.split("\n")) {
        if (line.length > 0) this.onLine(parseServerLine(line));
      }
    };
    socket.onclose = () => this.status.emit("closed");
    this.send(Verbs.join(this.options.room, this.options.name));
    const joinReply = await this.waitForLine();
    if (joinReply.kind === "home") {
      await this.relocation;
      return;
    }
    if (joinReply.kind !== "ok") throw new Error(`JOIN refused: ${describe(joinReply)}`);
    const tokens = this.options.authTokens ?? [this.options.token];
    let authed = false;
    let lastRefusal = null;
    for (const t of tokens) {
      this.send(Verbs.auth(t));
      const authReply = await this.waitForLine();
      if (authReply.kind === "ok") {
        authed = true;
      } else {
        lastRefusal = authReply;
      }
    }
    if (!authed) throw new Error(`AUTH refused: ${describe(lastRefusal)}`);
    this.status.emit("joined");
  }
  /** Sends AUTH with a token on the open connection and resolves on OK.
   * Used by the resume flow: when the session AUTH is refused for missing
   * room membership, the client retries with an invite on the same socket
   * (the server keeps the resolved identity attached). */
  async authWithToken(token) {
    this.send(Verbs.auth(token));
    const authReply = await this.waitForLine();
    if (authReply.kind !== "ok") throw new Error(`AUTH refused: ${describe(authReply)}`);
  }
  send(text) {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN)
      throw new Error("connection is not open");
    socket.send(text + "\n");
  }
  sendMessage(text) {
    this.send(Verbs.msg(text));
  }
  sendMedia(envelope) {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN)
      throw new Error("connection is not open");
    socket.send(envelope);
  }
  async close() {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      this.send(Verbs.bye());
    } catch {
    }
    socket.close();
    this.socket = null;
  }
  onLine(ev) {
    this.events.emit(ev);
    if (ev.kind === "home") {
      for (const w of this.lineWaiters.splice(0)) {
        clearTimeout(w.timer);
        w.resolve(ev);
      }
      this.relocation = this.relocation.then(() => this.relocate(ev.node));
      return;
    }
    if (!_SfuConnection.REPLY_KINDS.has(ev.kind)) return;
    const waiter = this.lineWaiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(ev);
      return;
    }
    if (this.pendingLines.length < 16) this.pendingLines.push(ev);
  }
  /** Reserved clustering seam (federation-client_20260928): a HOME line
   * relocates the live socket to another node — close, derive the node's
   * ws url, re-run the same JOIN + AUTH handshake with the same identity.
   * A malformed node url or a refused handshake is swallowed into an
   * 'error' status; the client never relocates on garbage. */
  async relocate(node) {
    if (node.length === 0 || this.relocating) return;
    this.relocating = true;
    try {
      let url;
      try {
        url = nodeWsUrl(node);
      } catch {
        return;
      }
      const socket = this.socket;
      if (socket !== null) {
        socket.onclose = null;
        socket.close();
        this.socket = null;
      }
      this.options = { ...this.options, url };
      await this.connect();
    } catch {
      this.status.emit("error");
    } finally {
      this.relocating = false;
    }
  }
  /** Resolves on the next server line (internal handshake helper). */
  waitForLine(timeoutMs = 5e3) {
    while (this.pendingLines.length > 0) {
      const queued = this.pendingLines.shift();
      if (_SfuConnection.REPLY_KINDS.has(queued.kind)) return Promise.resolve(queued);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.lineWaiters.findIndex((w) => w.resolve === resolve);
        if (index >= 0) this.lineWaiters.splice(index, 1);
        reject(new Error("timed out waiting for server reply"));
      }, timeoutMs);
      this.lineWaiters.push({ resolve, reject, timer });
    });
  }
};
function describe(ev) {
  return ev.kind === "err" ? ev.reason : ev.kind;
}
function nodeWsUrl(node) {
  const url = new URL(node);
  if (url.protocol === "https:") url.protocol = "wss:";
  else if (url.protocol === "http:") url.protocol = "ws:";
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.endsWith("/ws")) url.pathname = `${path}/ws`;
  return url.toString();
}
var SfuEvent = class {
  constructor(replay = false) {
    this.replay = replay;
  }
  handlers = /* @__PURE__ */ new Set();
  buffer = [];
  add(handler) {
    this.handlers.add(handler);
    if (this.replay && this.buffer.length > 0) {
      const snapshot = this.buffer.slice();
      queueMicrotask(() => {
        if (this.handlers.has(handler)) for (const value of snapshot) handler(value);
      });
    }
    return () => this.handlers.delete(handler);
  }
  remove(handler) {
    this.handlers.delete(handler);
  }
  emit(value) {
    if (this.replay) {
      this.buffer.push(value);
      if (this.buffer.length > 1e3) this.buffer.shift();
    }
    for (const handler of [...this.handlers]) handler(value);
  }
  /** Drops the replay buffer — "everything so far is seen". Gates and
   * callers that attach a waiter AFTER living traffic call this first, or
   * the replay hands them stale events (the moderation-gate lesson). */
  clearBuffer() {
    this.buffer.length = 0;
  }
};

// ../protocol/src/auth.ts
function awaitIdent(connection, timeoutMs = 5e3) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve(null);
    }, timeoutMs);
    const off = connection.events.add((ev) => {
      if (ev.kind !== "ident") return;
      clearTimeout(timer);
      off();
      resolve({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role });
    });
  });
}

// ../protocol/src/uploads.ts
var UPLOAD_ID_CLASS = "[0-9A-HJKMNP-TV-Z]";
var UPLOAD_PATH = new RegExp(`^/u/(${UPLOAD_ID_CLASS}{8})/(.+)$`);

// ../voice/src/capture.ts
var CAPTURE_BUDGET_MS = {
  "240p15": 1e3 / 15,
  "240p30": 1e3 / 30,
  "480p15": 1e3 / 15
};

// ../voice/src/index.ts
var MULTIRATE = {
  sampleRate: 16e3,
  /** One 20 ms Opus frame at 16 kHz. */
  windowSamples: 320,
  windowMs: 20,
  opusBitrate: 24e3
};
var SpeakingAnnouncer = class {
  constructor(holdWindows = 15, maxStreak = 1 << 20) {
    this.holdWindows = holdWindows;
    this.maxStreak = maxStreak;
  }
  speaking = false;
  silentStreak = 0;
  feed(speakingNow) {
    if (speakingNow) {
      this.silentStreak = 0;
      if (this.speaking) return null;
      this.speaking = true;
      return "on";
    }
    if (!this.speaking) return null;
    this.silentStreak = Math.min(this.silentStreak + 1, this.maxStreak);
    if (this.silentStreak < this.holdWindows) return null;
    this.speaking = false;
    this.silentStreak = 0;
    return "off";
  }
};

// src/index.ts
var QOV_PACKET_VIDEO = 0;
var ENVELOPE_MEDIA_VIDEO = 0;
var ENVELOPE_MEDIA_AUDIO = 1;
var QordBot = class _QordBot {
  connection;
  identity;
  options;
  pump = null;
  playResolve = null;
  published = false;
  closed = false;
  constructor() {
  }
  /** Performs the bot handshake and returns the resolved identity.
   * Rejects (and tears the socket down) when the account is not a bot —
   * bots are voice-only, and everything downstream depends on the flag. */
  static async connect(options) {
    const bot = new _QordBot();
    bot.options = {
      sid: options.sid ?? 7,
      room: options.room ?? "general",
      frameMs: options.frameMs ?? 100,
      speakingAnnouncer: options.speakingAnnouncer ?? true
    };
    const conn = new SfuConnection({
      url: options.url,
      room: bot.options.room,
      name: "",
      // nameless: pre-AUTH sessions are anonymous, so the AUTH
      // correction announces `JOINED name=… bot=1`. Joining WITH a name
      // would suppress the correction and rooms would never learn the flag.
      token: options.token,
      socketFactory: options.socketFactory
    });
    bot.connection = conn;
    const identPromise = awaitIdent(conn);
    await conn.connect();
    const ident = await identPromise;
    if (!ident || ident.role !== "bot") {
      await conn.close();
      throw new Error(
        ident ? `token belongs to ${ident.name}#${ident.discrim} (role=${ident.role}) \u2014 not a bot; mint one via BOT_MINT` : "no identity announced \u2014 the token did not resolve to a bot account"
      );
    }
    bot.identity = { user: ident.user, name: ident.name, discrim: ident.discrim, role: "bot" };
    return bot;
  }
  get id() {
    return this.identity;
  }
  /** Publishes the audio sid and pumps `source` through the QOA path until
   * end-of-stream (or `stop()`). Resolves with the number of QOA frames
   * encoded when playback ends. */
  async play(source) {
    if (this.closed) throw new Error("bot is closed");
    if (this.pump) throw new Error("play() already running");
    const { sid } = this.options;
    this.connection.send(Verbs.publish(sid, "audio"));
    const qov = new QovEncoder(160, 120, 30, 1, 0, 16, false, void 0, void 0, 1, MULTIRATE.sampleRate, false, false);
    qov.writeHeader();
    this.connection.send(Verbs.config(sid, Buffer.from(qov.headerBytes()).toString("base64")));
    const sender = new QovStreamSender(
      (packet) => this.connection.sendMedia(writeMediaEnvelope(sid, 1, packet))
    );
    qov.onChunk = (chunk) => sender.sendChunk(chunk, true);
    this.published = true;
    const announcer = new SpeakingAnnouncer();
    if (this.options.speakingAnnouncer) {
      announcer.feed(false);
      const state = announcer.feed(true);
      if (state === "on") this.connection.send(Verbs.speaking(true));
    }
    const frameSamples = Math.round(MULTIRATE.sampleRate * this.options.frameMs / 1e3);
    let frames = 0;
    await new Promise((resolve) => {
      this.playResolve = resolve;
      this.pump = setInterval(() => {
        const pcm = source.readFrame();
        if (pcm === null) {
          this.stop();
          return;
        }
        qov.encodeAudio(pcm, Math.round(frames * frameSamples * (1e6 / MULTIRATE.sampleRate)));
        sender.flushAudioBatch();
        frames++;
      }, this.options.frameMs);
    });
    source.close();
    if (!this.closed) {
      if (this.options.speakingAnnouncer) this.connection.send(Verbs.speaking(false));
      this.unpublish();
    }
    return frames;
  }
  /** Mixed publish (mixed-recordings_20260925): ONE sid carrying video
   * frames interleaved with the source's QOA audio. Still ONE audio PUBLISH
   * — bots are voice-only, and the SFU is envelope-only (it routes and
   * records by sid, never opening packets), so video chunk packets ride the
   * audio sid untouched. The CONFIG header is honest: real dims AND real
   * audio fields (mono 16 kHz) — the header is what makes the sid
   * recordable and what lets players extract the audio track. Envelope
   * mediaType stays honest per packet (browser convention: 0 video,
   * 1 audio). */
  async playMixed(source, video) {
    if (this.closed) throw new Error("bot is closed");
    if (this.pump) throw new Error("play() already running");
    const { sid } = this.options;
    this.connection.send(Verbs.publish(sid, "audio"));
    const qov = new QovEncoder(
      video.width,
      video.height,
      video.fps,
      1,
      4 | 16,
      16,
      true,
      50,
      void 0,
      1,
      MULTIRATE.sampleRate,
      false,
      false
    );
    qov.writeHeader();
    this.connection.send(Verbs.config(sid, Buffer.from(qov.headerBytes()).toString("base64")));
    const sender = new QovStreamSender(
      (packet) => this.connection.sendMedia(writeMediaEnvelope(
        sid,
        packet.length > 5 && packet[5] === QOV_PACKET_VIDEO ? ENVELOPE_MEDIA_VIDEO : ENVELOPE_MEDIA_AUDIO,
        packet
      ))
    );
    qov.onChunk = (chunk) => sender.sendChunk(chunk, (chunk[0] ?? 0) >= 16);
    this.published = true;
    const announcer = new SpeakingAnnouncer();
    if (this.options.speakingAnnouncer) {
      announcer.feed(false);
      const state = announcer.feed(true);
      if (state === "on") this.connection.send(Verbs.speaking(true));
    }
    const frameSamples = Math.round(MULTIRATE.sampleRate * this.options.frameMs / 1e3);
    let frames = 0;
    await new Promise((resolve) => {
      this.playResolve = resolve;
      this.pump = setInterval(() => {
        const pcm = source.readFrame();
        if (pcm === null) {
          this.stop();
          return;
        }
        qov.encodeAudio(pcm, Math.round(frames * frameSamples * (1e6 / MULTIRATE.sampleRate)));
        const pixels = video.frameAt(frames);
        if (pixels !== null) {
          const ts = Math.round(frames * 1e6 / video.fps);
          if (frames % 10 === 0) qov.encodeKeyframe(pixels, ts);
          else qov.encodePFrame(pixels, ts);
        }
        sender.flushAudioBatch();
        frames++;
      }, this.options.frameMs);
    });
    source.close();
    if (!this.closed) {
      if (this.options.speakingAnnouncer) this.connection.send(Verbs.speaking(false));
      this.unpublish();
    }
    return frames;
  }
  /** Stops an in-flight play() early (the promise resolves). */
  stop() {
    this.stopPump();
    const resolve = this.playResolve;
    this.playResolve = null;
    resolve?.();
  }
  /** Idempotent teardown: unpublish (if published) + BYE + socket close. */
  async close() {
    if (this.closed) return;
    this.stop();
    this.unpublish();
    this.closed = true;
    await this.connection.close();
  }
  stopPump() {
    if (this.pump !== null) {
      clearInterval(this.pump);
      this.pump = null;
    }
  }
  unpublish() {
    if (!this.published) return;
    this.published = false;
    try {
      this.connection.send(Verbs.unpublish(this.options.sid));
    } catch {
    }
  }
};

// test/mixed.test.ts
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var VIDEO_PACKET = 0;
var AUDIO_PACKET = 1;
var AUDIO_BATCH_PACKET = 3;
var FakeSocket = class {
  sent = [];
  binary = [];
  onmessage = null;
  onclose = null;
  onerror = null;
  binaryType = "";
  readyState = 1;
  openHandler = null;
  set onopen(fn) {
    this.openHandler = fn;
    if (fn) queueMicrotask(() => fn());
  }
  get onopen() {
    return this.openHandler;
  }
  replies = [];
  send(data) {
    if (typeof data !== "string") {
      this.binary.push(new Uint8Array(data));
      return;
    }
    this.sent.push(data.trim());
    const reply = this.replies.shift();
    if (reply) for (const l of reply) this.onmessage?.({ data: l });
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
};
var ScriptedSource = class {
  constructor(count) {
    this.count = count;
    this.frames = count;
  }
  frames;
  pulled = 0;
  readFrame() {
    if (this.pulled >= this.count) return null;
    this.pulled++;
    return new Float32Array(1600).fill(0.2);
  }
  close() {
  }
};
function colorFrames(width = 160, height = 120) {
  return {
    width,
    height,
    fps: 10,
    frameAt: (tick) => {
      const px = new Uint8ClampedArray(width * height * 4);
      const shade = tick * 40 % 256;
      for (let i = 0; i < px.length; i += 4) {
        px[i] = shade;
        px[i + 3] = 255;
      }
      return px;
    }
  };
}
async function connectedBot(extra = {}) {
  const socket = new FakeSocket();
  socket.replies = [["OK"], ["OK", "IDENT user=5 name=jingle discrim=1234 role=bot"]];
  const bot = await QordBot.connect({
    url: "ws://fake/ws",
    token: "bot_test",
    frameMs: 1,
    socketFactory: () => socket,
    ...extra
  });
  return { bot, socket };
}
function packetKind(packet) {
  return packet[7] ?? -1;
}
async function main() {
  console.log("QordBot playMixed:");
  {
    const { bot, socket } = await connectedBot();
    const frames = await bot.playMixed(new ScriptedSource(5), colorFrames());
    check(
      socket.sent[2] === "PUBLISH 7 audio",
      `one audio publish \u2014 bots are voice-only (got: ${socket.sent[2]})`
    );
    check(socket.sent[3].startsWith("CONFIG sid=7 data="), "CONFIG announces the recordable header");
    check(socket.sent[socket.sent.length - 1] === "UNPUBLISH 7", "EOS ends with UNPUBLISH");
    check(frames === 5, `pump reports ${frames} frames`);
    await bot.close();
  }
  {
    const { bot, socket } = await connectedBot();
    await bot.playMixed(new ScriptedSource(2), colorFrames());
    const configLine = socket.sent.find((l) => l.startsWith("CONFIG sid=7 data="));
    const sentHeader = Buffer.from(configLine.slice("CONFIG sid=7 data=".length), "base64");
    const ref = new QovEncoder(160, 120, 10, 1, 4 | 16, 16, true, 50, void 0, 1, 16e3, false, false);
    ref.writeHeader();
    check(
      Buffer.compare(sentHeader, Buffer.from(ref.headerBytes())) === 0,
      "CONFIG header is the honest mixed header (dims + mono 16 kHz)"
    );
    await bot.close();
  }
  {
    const { bot, socket } = await connectedBot();
    await bot.playMixed(new ScriptedSource(5), colorFrames());
    const kinds = socket.binary.map(packetKind);
    const video = kinds.filter((k) => k === VIDEO_PACKET).length;
    const audio = kinds.filter((k) => k === AUDIO_PACKET || k === AUDIO_BATCH_PACKET).length;
    check(video >= 5, `video packets flowed (${video})`);
    check(audio >= 5, `audio packets flowed (${audio})`);
    check(socket.binary.every((p) => p[0] === 7), "every envelope rides sid 7");
    check(
      socket.binary.every((p) => packetKind(p) === VIDEO_PACKET ? p[1] === 0 : p[1] === 1),
      "mediaType byte matches the packet kind"
    );
    await bot.close();
  }
  {
    const { bot, socket } = await connectedBot();
    const sparse = colorFrames();
    const original = sparse.frameAt;
    sparse.frameAt = (tick) => tick % 2 === 0 ? original(tick) : null;
    await bot.playMixed(new ScriptedSource(4), sparse);
    const video = socket.binary.filter((p) => packetKind(p) === VIDEO_PACKET).length;
    check(video === 3, `skipped ticks send no video packets (${video} = 2 frames + 1 sync)`);
    const audio = socket.binary.filter((p) => packetKind(p) !== VIDEO_PACKET).length;
    check(audio >= 4, `audio continues through skipped video ticks (${audio})`);
    await bot.close();
  }
  {
    const { bot, socket } = await connectedBot();
    const playing = bot.playMixed(new ScriptedSource(1e4), colorFrames());
    setTimeout(() => bot.stop(), 30);
    await playing;
    check(socket.sent.includes("UNPUBLISH 7"), "stop() path unpublishes the mixed sid");
    await bot.close();
  }
  console.log(failures === 0 ? "BOT MIXED TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
main().then((code) => process.exit(code));
