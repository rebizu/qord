var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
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

// ../../packages/qov/src/qov-types.ts
function chunkHasSizePrefix(flags) {
  return (flags & (QOV_CHUNK_FLAG_COMPRESSED | QOV_CHUNK_FLAG_RANGE)) !== 0;
}
function getChunkTypeName(type) {
  if (type === void 0 || type === null) {
    return "INVALID(undefined)";
  }
  switch (type) {
    case QOV_CHUNK_SYNC:
      return "SYNC";
    case QOV_CHUNK_KEYFRAME:
      return "KEYFRAME";
    case QOV_CHUNK_PFRAME:
      return "PFRAME";
    case QOV_CHUNK_BFRAME:
      return "BFRAME";
    case QOV_CHUNK_AUDIO:
      return "AUDIO";
    case QOV_CHUNK_INDEX:
      return "INDEX";
    case QOV_CHUNK_END:
      return "END";
    default:
      return `UNKNOWN(0x${type.toString(16)})`;
  }
}
function deriveLossyParams(quality) {
  quality = Math.max(0, Math.min(100, quality));
  const yQuant = Math.max(1, Math.min(64, 1 + Math.floor((100 - quality) / 8)));
  const uvQuant = Math.max(1, Math.min(64, 2 + Math.floor((100 - quality) / 4)));
  const temporalThresh = Math.max(0, Math.min(32, Math.floor((100 - quality) / 12)));
  const dctQp = Math.max(0, Math.min(51, 51 - Math.floor(quality * 51 / 100)));
  return { yQuant, uvQuant, temporalThresh, dctQp };
}
function getQualityName(quality) {
  if (quality >= 95) return "Near-lossless";
  if (quality >= 85) return "High";
  if (quality >= 70) return "Medium-High";
  if (quality >= 50) return "Medium";
  if (quality >= 30) return "Low";
  return "Very Low";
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
var QOV_FLAG_HAS_ALPHA, QOV_FLAG_HAS_MOTION, QOV_FLAG_HAS_INDEX, QOV_FLAG_HAS_BFRAMES, QOV_FLAG_EXP_GOLOB, QOV_FLAG_ENHANCED_COMP, QOV_FLAG_INTRA_REFRESH, QOV_FLAG_LOSSY_MODE, QOV_FLAG_DCT_ENABLED, QOV_FLAG_INTRA_DCT_KF, QOV_VERSION_ORIGINAL, QOV_VERSION_EXTENDED, QOV_VERSION_LOSSY, QOV_MAX_DIMENSION, QOV_MAX_PIXELS, QOV_COLORSPACE_SRGB, QOV_COLORSPACE_SRGBA, QOV_COLORSPACE_LINEAR, QOV_COLORSPACE_LINEAR_A, QOV_COLORSPACE_YUV420, QOV_COLORSPACE_YUV422, QOV_COLORSPACE_YUV444, QOV_COLORSPACE_YUVA420, QOV_CHUNK_SYNC, QOV_CHUNK_KEYFRAME, QOV_CHUNK_PFRAME, QOV_CHUNK_BFRAME, QOV_CHUNK_AUDIO, QOV_CHUNK_INDEX, QOV_CHUNK_END, QOV_CHUNK_FLAG_YUV, QOV_CHUNK_FLAG_MOTION, QOV_CHUNK_FLAG_STRUCTURED, QOV_CHUNK_FLAG_COMPRESSED, QOV_CHUNK_FLAG_DCT_BLOCKS, QOV_CHUNK_FLAG_EXP_GOLOB, QOV_CHUNK_FLAG_REFRESH_BAND, QOV_CHUNK_FLAG_RANGE, QOV_CHUNK_AUDIO_FLAG_OPUS, QOV_AUDIO_RATE_SPEECH, QOV_INTRA_REFRESH_BANDS, QOV_COMPRESSION_NONE, QOV_COMPRESSION_LZ4, QOV_OP_DCT_Y, QOV_OP_DCT_UV, QOV_OP_DCT_SKIP, QOV_OP_DCT_ZERO, QOV_OP_SKIP_SIMILAR, QOV_OP_SKIP_SIMILAR_LONG;
var init_qov_types = __esm({
  "../../packages/qov/src/qov-types.ts"() {
    "use strict";
    QOV_FLAG_HAS_ALPHA = 1;
    QOV_FLAG_HAS_MOTION = 2;
    QOV_FLAG_HAS_INDEX = 4;
    QOV_FLAG_HAS_BFRAMES = 8;
    QOV_FLAG_EXP_GOLOB = 8;
    QOV_FLAG_ENHANCED_COMP = 16;
    QOV_FLAG_INTRA_REFRESH = 16;
    QOV_FLAG_LOSSY_MODE = 32;
    QOV_FLAG_DCT_ENABLED = 64;
    QOV_FLAG_INTRA_DCT_KF = 128;
    QOV_VERSION_ORIGINAL = 1;
    QOV_VERSION_EXTENDED = 2;
    QOV_VERSION_LOSSY = 3;
    QOV_MAX_DIMENSION = 16384;
    QOV_MAX_PIXELS = 8192 * 8192;
    QOV_COLORSPACE_SRGB = 0;
    QOV_COLORSPACE_SRGBA = 1;
    QOV_COLORSPACE_LINEAR = 2;
    QOV_COLORSPACE_LINEAR_A = 3;
    QOV_COLORSPACE_YUV420 = 16;
    QOV_COLORSPACE_YUV422 = 17;
    QOV_COLORSPACE_YUV444 = 18;
    QOV_COLORSPACE_YUVA420 = 19;
    QOV_CHUNK_SYNC = 0;
    QOV_CHUNK_KEYFRAME = 1;
    QOV_CHUNK_PFRAME = 2;
    QOV_CHUNK_BFRAME = 3;
    QOV_CHUNK_AUDIO = 16;
    QOV_CHUNK_INDEX = 240;
    QOV_CHUNK_END = 255;
    QOV_CHUNK_FLAG_YUV = 1;
    QOV_CHUNK_FLAG_MOTION = 2;
    QOV_CHUNK_FLAG_STRUCTURED = 4;
    QOV_CHUNK_FLAG_COMPRESSED = 16;
    QOV_CHUNK_FLAG_DCT_BLOCKS = 32;
    QOV_CHUNK_FLAG_EXP_GOLOB = 64;
    QOV_CHUNK_FLAG_REFRESH_BAND = 128;
    QOV_CHUNK_FLAG_RANGE = 8;
    QOV_CHUNK_AUDIO_FLAG_OPUS = 1;
    QOV_AUDIO_RATE_SPEECH = 16e3;
    QOV_INTRA_REFRESH_BANDS = 12;
    QOV_COMPRESSION_NONE = 0;
    QOV_COMPRESSION_LZ4 = 16;
    QOV_OP_DCT_Y = 80;
    QOV_OP_DCT_UV = 81;
    QOV_OP_DCT_SKIP = 82;
    QOV_OP_DCT_ZERO = 83;
    QOV_OP_SKIP_SIMILAR = 88;
    QOV_OP_SKIP_SIMILAR_LONG = 89;
  }
});

// ../../packages/qov/src/lz4.ts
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
function lz4Decompress(input, outputSize) {
  if (!Number.isSafeInteger(outputSize) || outputSize < 0) {
    throw new Error(`lz4Decompress: invalid output size ${outputSize}`);
  }
  if (input.length === 0) {
    if (outputSize !== 0) {
      throw new Error("lz4Decompress: empty input but non-zero output size");
    }
    return new Uint8Array(0);
  }
  const output = new Uint8Array(outputSize);
  let inPos = 0;
  let outPos = 0;
  const needInput = (n) => {
    if (inPos + n > input.length) {
      throw new Error(`lz4Decompress: truncated input at byte ${inPos} (need ${n}, ${input.length - inPos} left)`);
    }
  };
  while (inPos < input.length) {
    needInput(1);
    const token = input[inPos++];
    const literalLen = token >> 4;
    const matchLen = token & 15;
    let litLen = literalLen;
    if (literalLen === 15) {
      let b;
      do {
        needInput(1);
        b = input[inPos++];
        litLen += b;
      } while (b === 255);
    }
    needInput(litLen);
    if (outPos + litLen > outputSize) {
      throw new Error(`lz4Decompress: literal run overruns output (${outPos} + ${litLen} > ${outputSize})`);
    }
    for (let i = 0; i < litLen; i++) {
      output[outPos++] = input[inPos++];
    }
    if (inPos >= input.length) {
      break;
    }
    needInput(2);
    const offset = input[inPos++] | input[inPos++] << 8;
    if (offset === 0) {
      throw new Error(`lz4Decompress: invalid match offset 0 at input byte ${inPos - 2}`);
    }
    const matchPos = outPos - offset;
    if (matchPos < 0) {
      throw new Error(`lz4Decompress: match offset ${offset} reaches before output start at output byte ${outPos}`);
    }
    let mLen = matchLen + 4;
    if (matchLen === 15) {
      let b;
      do {
        needInput(1);
        b = input[inPos++];
        mLen += b;
      } while (b === 255);
    }
    if (outPos + mLen > outputSize) {
      throw new Error(`lz4Decompress: match copy overruns output (${outPos} + ${mLen} > ${outputSize})`);
    }
    for (let i = 0; i < mLen; i++) {
      output[outPos++] = output[matchPos + i];
    }
  }
  if (outPos !== outputSize) {
    throw new Error(`lz4Decompress: decompressed ${outPos} bytes but expected ${outputSize}`);
  }
  return output;
}
function hash4(data, pos) {
  const v = (data[pos] | data[pos + 1] << 8 | data[pos + 2] << 16 | data[pos + 3] << 24) >>> 0;
  return v * 2654435769 >>> 16 & 65535;
}
function match4(data, pos1, pos2) {
  return data[pos1] === data[pos2] && data[pos1 + 1] === data[pos2 + 1] && data[pos1 + 2] === data[pos2 + 2] && data[pos1 + 3] === data[pos2 + 3];
}
var init_lz4 = __esm({
  "../../packages/qov/src/lz4.ts"() {
    "use strict";
  }
});

// ../../packages/qov/src/range-coder.ts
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
function rangeDecode(input, rawLen) {
  const model = new RcModel();
  const out = new Uint8Array(rawLen);
  let pos = 0;
  const next = () => pos < input.length ? input[pos++] : 0;
  let range = 4294967295;
  pos++;
  let code = 0;
  for (let i = 0; i < 4; i++) code = code * 256 + next();
  for (let i = 0; i < rawLen; i++) {
    range = Math.floor(range / model.total);
    let v = Math.floor(code / range);
    if (v >= model.total) v = model.total - 1;
    let s = 0;
    while (model.cum[s + 1] <= v) s++;
    code -= model.cum[s] * range;
    range = range * model.freq[s];
    while (range < RC_TOP) {
      code = code * 256 + next();
      range = range * 256;
    }
    model.update(s);
    out[i] = s;
  }
  return out;
}
var RC_TOP, RC_STEP, RC_LIMIT, RcModel;
var init_range_coder = __esm({
  "../../packages/qov/src/range-coder.ts"() {
    "use strict";
    RC_TOP = 1 << 24;
    RC_STEP = 32;
    RC_LIMIT = 1 << 16;
    RcModel = class {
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
  }
});

// ../../packages/qov/src/color-utils.ts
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
function yuvToRgb(y, u, v) {
  const r = Math.round(y + 1.402 * (v - 128));
  const g = Math.round(y - 0.344 * (u - 128) - 0.714 * (v - 128));
  const b = Math.round(y + 1.772 * (u - 128));
  return {
    r: Math.max(0, Math.min(255, r)),
    g: Math.max(0, Math.min(255, g)),
    b: Math.max(0, Math.min(255, b))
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
function yuv420PlanesToRgba(yPlane, uPlane, vPlane, aPlane, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const uvWidth = Math.ceil(width / 2);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const yIdx = py * width + px;
      const uvIdx = Math.floor(py / 2) * uvWidth + Math.floor(px / 2);
      const y = yPlane[yIdx];
      const u = uPlane[uvIdx];
      const v = vPlane[uvIdx];
      const rgb = yuvToRgb(y, u, v);
      const outIdx = yIdx * 4;
      pixels[outIdx] = rgb.r;
      pixels[outIdx + 1] = rgb.g;
      pixels[outIdx + 2] = rgb.b;
      pixels[outIdx + 3] = aPlane ? aPlane[yIdx] : 255;
    }
  }
  return pixels;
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
function yuv422PlanesToRgba(yPlane, uPlane, vPlane, aPlane, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const uvWidth = Math.ceil(width / 2);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const yIdx = py * width + px;
      const uvIdx = py * uvWidth + Math.floor(px / 2);
      const y = yPlane[yIdx];
      const u = uPlane[uvIdx];
      const v = vPlane[uvIdx];
      const rgb = yuvToRgb(y, u, v);
      const outIdx = yIdx * 4;
      pixels[outIdx] = rgb.r;
      pixels[outIdx + 1] = rgb.g;
      pixels[outIdx + 2] = rgb.b;
      pixels[outIdx + 3] = aPlane ? aPlane[yIdx] : 255;
    }
  }
  return pixels;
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
function yuv444PlanesToRgba(yPlane, uPlane, vPlane, aPlane, width, height) {
  const size = width * height;
  const pixels = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < size; i++) {
    const y = yPlane[i];
    const u = uPlane[i];
    const v = vPlane[i];
    const rgb = yuvToRgb(y, u, v);
    const outIdx = i * 4;
    pixels[outIdx] = rgb.r;
    pixels[outIdx + 1] = rgb.g;
    pixels[outIdx + 2] = rgb.b;
    pixels[outIdx + 3] = aPlane ? aPlane[i] : 255;
  }
  return pixels;
}
var KR, KG, KB;
var init_color_utils = __esm({
  "../../packages/qov/src/color-utils.ts"() {
    "use strict";
    KR = 0.299;
    KG = 0.587;
    KB = 0.114;
  }
});

// ../../packages/qov/src/dct.ts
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
function inverseDCT(coeffs, out) {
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
      const val = 0.25 * sum + 128;
      out[y * 8 + x] = Math.max(0, Math.min(255, Math.round(val)));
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
var DCT_SIZE, PI, ZIGZAG, DEFAULT_QUANT_LUMA, DEFAULT_QUANT_CHROMA, COS_TABLE, C0;
var init_dct = __esm({
  "../../packages/qov/src/dct.ts"() {
    "use strict";
    DCT_SIZE = 8;
    PI = Math.PI;
    ZIGZAG = [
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
    DEFAULT_QUANT_LUMA = [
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
    DEFAULT_QUANT_CHROMA = [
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
    COS_TABLE = [];
    for (let i = 0; i < 8; i++) {
      COS_TABLE[i] = [];
      for (let j = 0; j < 8; j++) {
        COS_TABLE[i][j] = Math.cos((2 * i + 1) * j * PI / 16);
      }
    }
    C0 = 1 / Math.sqrt(2);
  }
});

// ../../packages/qov/src/exp-golomb.ts
var BitWriter, BitReader;
var init_exp_golomb = __esm({
  "../../packages/qov/src/exp-golomb.ts"() {
    "use strict";
    BitWriter = class {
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
    BitReader = class {
      constructor(readU8) {
        this.readU8 = readU8;
      }
      acc = 0;
      nbits = 0;
      bit() {
        if (this.nbits === 0) {
          this.acc = this.readU8();
          this.nbits = 8;
        }
        this.nbits--;
        return this.acc >>> this.nbits & 1;
      }
      ue() {
        let zeros = 0;
        while (this.bit() === 0) {
          if (++zeros > 31) return 4294967295;
        }
        let v = 1;
        for (let i = 0; i < zeros; i++) v = v << 1 | this.bit();
        return v - 1;
      }
      se() {
        const u = this.ue();
        return u & 1 ? (u >> 1) + 1 : -(u >> 1);
      }
    };
  }
});

// ../../packages/qov/src/dct-decode.ts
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
function decodeDctBlockInto(readU8, quantTable, qpBase, out, eg = false, bare = false) {
  let finalQp;
  if (bare) {
    finalQp = qpBase;
  } else {
    const qpByte = readU8();
    const qpDelta = (qpByte & 127) - 64;
    finalQp = Math.max(0, Math.min(100, qpBase + qpDelta));
  }
  const scale = 0.1 + finalQp * 0.1;
  const coeffs = new Float32Array(64);
  if (eg) {
    const r = new BitReader(readU8);
    coeffs[0] = r.se() * quantTable[0] * scale;
    let k2 = 1;
    for (; ; ) {
      const run = r.ue();
      if (run >= 64 - k2) break;
      k2 += run;
      const level = r.se();
      coeffs[ZIGZAG[k2]] = level * quantTable[ZIGZAG[k2]] * scale;
      k2++;
      if (k2 >= 64) break;
    }
    inverseDCTRaw(coeffs, out);
    return;
  }
  const dcRaw = readU8() << 8 | readU8();
  const dc = dcRaw & 32768 ? dcRaw - 65536 : dcRaw;
  coeffs[0] = dc * quantTable[0] * scale;
  let k = 1;
  for (; ; ) {
    const b1 = readU8();
    if (b1 === 0) {
      break;
    }
    if (b1 === 240) {
      k += 16;
      continue;
    }
    const run = b1 >> 4 & 15;
    const size = b1 & 15;
    k += run;
    if (k >= 64) break;
    let level = 0;
    if (size > 0) {
      let rawLevel = 0;
      for (let i = 0; i < size; i++) {
        rawLevel = rawLevel << 8 | readU8();
      }
      if (size === 1) level = rawLevel & 128 ? rawLevel - 256 : rawLevel;
      else if (size === 2) level = rawLevel & 32768 ? rawLevel - 65536 : rawLevel;
      else if (size === 3) level = rawLevel & 8388608 ? rawLevel - 16777216 : rawLevel;
      else level = rawLevel;
    }
    coeffs[ZIGZAG[k]] = level * quantTable[ZIGZAG[k]] * scale;
    k++;
  }
  inverseDCTRaw(coeffs, out);
}
function decodePlaneDctInto(readU8, plane, w, h, quant, opType, qpBase, blockBuf, bandR0 = -1, bandR1 = -1, eg = false, structured = false) {
  const blocksX = Math.ceil(w / 8);
  const blocksY = Math.ceil(h / 8);
  let blockIdx = 0;
  const totalBlocks = blocksX * blocksY;
  if (structured) {
    let qpAbs = Math.max(0, Math.min(100, qpBase + (readU8() - 64)));
    for (; ; ) {
      let byte, run = 0;
      do {
        byte = readU8();
        run += byte;
      } while (byte === 255);
      for (let n = 0; n < run && blockIdx < totalBlocks; n++, blockIdx++) {
        const blockRow2 = Math.floor(blockIdx / blocksX);
        if (blockRow2 < bandR0 || blockRow2 >= bandR1) continue;
        const bx2 = blockIdx % blocksX * 8;
        const by2 = blockRow2 * 8;
        const pred2 = intraPred(plane, w, h, bx2, by2);
        for (let y = 0; y < 8; y++) {
          if (by2 + y >= h) break;
          for (let x = 0; x < 8; x++) {
            if (bx2 + x >= w) break;
            plane[(by2 + y) * w + bx2 + x] = pred2;
          }
        }
      }
      if (blockIdx >= totalBlocks) break;
      const bx = blockIdx % blocksX * 8;
      const by = Math.floor(blockIdx / blocksX) * 8;
      const blockRow = Math.floor(blockIdx / blocksX);
      const inBand = blockRow >= bandR0 && blockRow < bandR1;
      const pred = inBand ? intraPred(plane, w, h, bx, by) : 0;
      decodeDctBlockInto(readU8, quant, qpAbs, blockBuf, eg, true);
      for (let y = 0; y < 8; y++) {
        if (by + y >= h) break;
        for (let x = 0; x < 8; x++) {
          if (bx + x >= w) break;
          const idx = (by + y) * w + (bx + x);
          const res = blockBuf[y * 8 + x];
          const base = inBand ? pred : plane[idx];
          plane[idx] = Math.max(0, Math.min(255, base + res));
        }
      }
      blockIdx++;
    }
    return;
  }
  while (blockIdx < totalBlocks) {
    const b1 = readU8();
    if (b1 === QOV_OP_DCT_SKIP) {
      const count = readU8();
      for (let n = 0; n < count && blockIdx < totalBlocks; n++, blockIdx++) {
        const blockRow = Math.floor(blockIdx / blocksX);
        if (blockRow < bandR0 || blockRow >= bandR1) continue;
        const bx = blockIdx % blocksX * 8;
        const by = blockRow * 8;
        const pred = intraPred(plane, w, h, bx, by);
        for (let y = 0; y < 8; y++) {
          if (by + y >= h) break;
          for (let x = 0; x < 8; x++) {
            if (bx + x >= w) break;
            plane[(by + y) * w + bx + x] = pred;
          }
        }
      }
    } else if (b1 === QOV_OP_DCT_ZERO) {
      blockIdx += readU8();
    } else if (b1 === opType) {
      const bx = blockIdx % blocksX * 8;
      const by = Math.floor(blockIdx / blocksX) * 8;
      const blockRow = Math.floor(blockIdx / blocksX);
      const inBand = blockRow >= bandR0 && blockRow < bandR1;
      const pred = inBand ? intraPred(plane, w, h, bx, by) : 0;
      decodeDctBlockInto(readU8, quant, qpBase, blockBuf, eg);
      for (let y = 0; y < 8; y++) {
        if (by + y >= h) break;
        for (let x = 0; x < 8; x++) {
          if (bx + x >= w) break;
          const idx = (by + y) * w + (bx + x);
          const res = blockBuf[y * 8 + x];
          const base = inBand ? pred : plane[idx];
          plane[idx] = Math.max(0, Math.min(255, base + res));
        }
      }
      blockIdx++;
    } else {
      console.warn(`Unexpected opcode 0x${b1.toString(16)} in DCT block stream at block ${blockIdx}`);
      blockIdx++;
    }
  }
}
function decodeIntraPlaneDctInto(readU8, plane, w, h, quant, opType, qpBase, blockBuf, eg = false) {
  const blocksX = Math.ceil(w / 8);
  const blocksY = Math.ceil(h / 8);
  let blockIdx = 0;
  const totalBlocks = blocksX * blocksY;
  while (blockIdx < totalBlocks) {
    const b1 = readU8();
    if (b1 === QOV_OP_DCT_SKIP || b1 === QOV_OP_DCT_ZERO) {
      const count = readU8();
      for (let n = 0; n < count && blockIdx < totalBlocks; n++, blockIdx++) {
        const bx = blockIdx % blocksX * 8;
        const by = Math.floor(blockIdx / blocksX) * 8;
        const pred = intraPred(plane, w, h, bx, by);
        for (let y = 0; y < 8; y++) {
          if (by + y >= h) break;
          for (let x = 0; x < 8; x++) {
            if (bx + x >= w) break;
            plane[(by + y) * w + bx + x] = pred;
          }
        }
      }
    } else if (b1 === opType) {
      const bx = blockIdx % blocksX * 8;
      const by = Math.floor(blockIdx / blocksX) * 8;
      const pred = intraPred(plane, w, h, bx, by);
      decodeDctBlockInto(readU8, quant, qpBase, blockBuf, eg);
      for (let y = 0; y < 8; y++) {
        if (by + y >= h) break;
        for (let x = 0; x < 8; x++) {
          if (bx + x >= w) break;
          const idx = (by + y) * w + bx + x;
          plane[idx] = Math.max(0, Math.min(255, pred + blockBuf[y * 8 + x]));
        }
      }
      blockIdx++;
    } else {
      console.warn(`Unexpected opcode 0x${b1.toString(16)} in intra DCT block stream at block ${blockIdx}`);
      blockIdx++;
    }
  }
}
var init_dct_decode = __esm({
  "../../packages/qov/src/dct-decode.ts"() {
    "use strict";
    init_dct();
    init_qov_types();
    init_exp_golomb();
  }
});

// ../../packages/qov/src/motion.ts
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
function parseMvBlock(readU8, width, height) {
  const id = readU8();
  const halfPel = id === 3;
  const blockSize = id === 0 ? 8 : id === 2 ? 32 : 16;
  const count = readU8() << 8 | readU8();
  const gridW = Math.ceil(width / blockSize);
  const gridH = Math.ceil(height / blockSize);
  const total = gridW * gridH;
  const vx = new Int8Array(total);
  const vy = new Int8Array(total);
  for (let i = 0; i < count; i++) {
    const bx = readU8(), by = readU8();
    if (i < total) {
      vx[i] = bx << 24 >> 24;
      vy[i] = by << 24 >> 24;
    }
  }
  return { blockSize, gridW, gridH, vx, vy, halfPel };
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
var BLOCK_SIZE, MAX_VECTOR;
var init_motion = __esm({
  "../../packages/qov/src/motion.ts"() {
    "use strict";
    init_qov_types();
    BLOCK_SIZE = 16;
    MAX_VECTOR = 127;
  }
});

// ../../packages/qov/src/qoa.ts
function createLms() {
  return {
    history: new Int16Array(4),
    weights: new Int16Array(4)
  };
}
var QOA_MIN_FILE_SIZE, QOA_MAX_CHANNELS, QOA_SLICE_LEN, QOA_SLICES_PER_FRAME, QOA_FRAME_LEN, QOA_HEADER_SIZE, QOA_MAGIC, QoaDecoder, QoaEncoder, QOA_DEQUANT_TAB;
var init_qoa = __esm({
  "../../packages/qov/src/qoa.ts"() {
    "use strict";
    QOA_MIN_FILE_SIZE = 16;
    QOA_MAX_CHANNELS = 8;
    QOA_SLICE_LEN = 20;
    QOA_SLICES_PER_FRAME = 256;
    QOA_FRAME_LEN = QOA_SLICES_PER_FRAME * QOA_SLICE_LEN;
    QOA_HEADER_SIZE = 8;
    QOA_MAGIC = 1903124838;
    QoaDecoder = class {
      totalSamples = 0;
      totalFrames = 0;
      // Decoding state per channel
      lms = [];
      constructor() {
      }
      decodeFrame(data) {
        if (data.length < 16) return null;
        let p = 0;
        const frameHeader = data[p++] << 24 | data[p++] << 16 | data[p++] << 8 | data[p++];
        const channels = frameHeader >> 24 & 255;
        const samplerate = frameHeader & 16777215;
        const fsamples = data[p++] << 8 | data[p++];
        const frameSize = data[p++] << 8 | data[p++];
        if (channels === 0 || channels > QOA_MAX_CHANNELS) return null;
        this.lms = [];
        for (let c = 0; c < channels; c++) {
          const lms = createLms();
          for (let i = 0; i < 4; i++) {
            const h = data[p++] << 8 | data[p++];
            lms.history[i] = h << 16 >> 16;
          }
          for (let i = 0; i < 4; i++) {
            const w = data[p++] << 8 | data[p++];
            lms.weights[i] = w << 16 >> 16;
          }
          this.lms.push(lms);
        }
        const dataSize = frameSize - 8 - channels * 16;
        const slicesPerChannel = Math.floor(dataSize / 8 / channels);
        const outputSamples = new Float32Array(fsamples * channels);
        let sampleIdx = 0;
        for (let s = 0; s < slicesPerChannel; s++) {
          for (let c = 0; c < channels; c++) {
            const b0 = data[p++];
            const b1 = data[p++];
            const b2 = data[p++];
            const b3 = data[p++];
            const b4 = data[p++];
            const b5 = data[p++];
            const b6 = data[p++];
            const b7 = data[p++];
            const scalefactor = b0 >> 4 & 15;
            let slice = BigInt(b0) << 56n | BigInt(b1) << 48n | BigInt(b2) << 40n | BigInt(b3) << 32n | BigInt(b4) << 24n | BigInt(b5) << 16n | BigInt(b6) << 8n | BigInt(b7);
            const lms = this.lms[c];
            const weights = lms.weights;
            const history = lms.history;
            for (let i = 0; i < 20; i++) {
              const ridx = BigInt(19 - i);
              const quantized = Number(slice >> ridx * 3n & 0x7n);
              let prediction = 0;
              for (let k = 0; k < 4; k++) {
                prediction += weights[k] * history[k];
              }
              prediction >>= 13;
              const dequantized = this.dequantize(quantized, scalefactor);
              const reconstructed = Math.max(-32768, Math.min(32767, prediction + dequantized));
              const delta = dequantized >> 4;
              for (let k = 0; k < 4; k++) {
                weights[k] += history[k] < 0 ? -delta : delta;
              }
              history[0] = history[1];
              history[1] = history[2];
              history[2] = history[3];
              history[3] = reconstructed;
              if (sampleIdx < fsamples) {
                const globalSampleIdx = (s * QOA_SLICE_LEN + i) * channels + c;
                if (globalSampleIdx < outputSamples.length) {
                  outputSamples[globalSampleIdx] = reconstructed / 32768;
                }
              }
            }
          }
        }
        return {
          samples: outputSamples,
          header: {
            channels,
            samplerate,
            samples: fsamples,
            frameSize
          }
        };
      }
      // Standard QOA Dequantization Table
      // Access via: qoa_dequant_tab[scalefactor][quantized]
      // But usually implemented as table lookups for scale factors
      // Scale factors are 1/root(2) approx?
      // Reciprocal table?
      // From qoa.h:
      // int qoa_dequant_tab[16][8];
      dequantize(quantized, scalefactor) {
        const table = QOA_DEQUANT_TAB[scalefactor];
        return table[quantized];
      }
    };
    QoaEncoder = class {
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
    QOA_DEQUANT_TAB = [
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
  }
});

// ../../packages/qov/src/qov-encoder.ts
var GrowableBuffer, QovEncoder;
var init_qov_encoder = __esm({
  "../../packages/qov/src/qov-encoder.ts"() {
    "use strict";
    init_qov_types();
    init_lz4();
    init_range_coder();
    init_color_utils();
    init_dct();
    init_dct_decode();
    init_exp_golomb();
    init_qov_types();
    init_motion();
    init_qoa();
    GrowableBuffer = class {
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
    QovEncoder = class {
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
  }
});

// ../../packages/qov/src/qov-decoder.ts
var QovDecoder;
var init_qov_decoder = __esm({
  "../../packages/qov/src/qov-decoder.ts"() {
    "use strict";
    init_qov_types();
    init_dct();
    init_dct_decode();
    init_lz4();
    init_range_coder();
    init_qov_types();
    init_motion();
    init_color_utils();
    init_qoa();
    QovDecoder = class {
      data;
      pos = 0;
      header;
      index = new Array(64);
      prevPixel = { r: 0, g: 0, b: 0, a: 255 };
      prevFrame = null;
      currFrame = null;
      headerSize = 24;
      // 24 bytes for v1/v2, 32 bytes for v3 (lossy)
      frameCount = 0;
      // For debug logging
      // YUV mode state
      isYuvMode = false;
      hasYuvAlpha = false;
      prevYPlane = null;
      prevUPlane = null;
      prevVPlane = null;
      prevAPlane = null;
      currYPlane = null;
      currUPlane = null;
      currVPlane = null;
      currAPlane = null;
      // For decompression - allow reading from a temporary buffer
      activeData = null;
      activePos = 0;
      qoaDecoder = new QoaDecoder();
      constructor(data) {
        this.data = data;
        this.resetIndex();
      }
      resetIndex() {
        for (let i = 0; i < 64; i++) {
          this.index[i] = { r: 0, g: 0, b: 0, a: 0 };
        }
      }
      readU8() {
        if (this.activeData) {
          if (this.activePos >= this.activeData.length) {
            throw new Error(`readU8: activePos ${this.activePos} >= activeData.length ${this.activeData.length}`);
          }
          return this.activeData[this.activePos++];
        }
        if (this.pos >= this.data.length) {
          throw new Error(`readU8: pos ${this.pos} >= data.length ${this.data.length}`);
        }
        return this.data[this.pos++];
      }
      readU16() {
        return this.readU8() << 8 | this.readU8();
      }
      readU32() {
        return (this.readU8() << 24 | this.readU8() << 16 | this.readU8() << 8 | this.readU8()) >>> 0;
      }
      // Setup to read from decompressed data
      setActiveData(data) {
        this.activeData = data;
        this.activePos = 0;
      }
      colorHash(c) {
        return (c.r * 3 + c.g * 5 + c.b * 7 + c.a * 11) % 64;
      }
      decodeHeader() {
        this.pos = 0;
        const magic = String.fromCharCode(
          this.data[0],
          this.data[1],
          this.data[2],
          this.data[3]
        );
        if (magic !== "qovf") {
          throw new Error(`Invalid QOV magic: ${magic}`);
        }
        this.pos = 4;
        const version = this.readU8();
        if (version === 1) {
          throw new Error("Unsupported QOV version: 0x01 (deprecated in v3.10; re-encode with a current encoder)");
        }
        if (version !== 2 && version !== 3) {
          throw new Error(`Unsupported QOV version: ${version}`);
        }
        const isLossyVersion = version === QOV_VERSION_LOSSY;
        console.log(`[Decoder] Version 0x${version.toString(16)}, lossy capable: ${isLossyVersion}`);
        const flags = this.readU8();
        const isLossyMode = (flags & QOV_FLAG_LOSSY_MODE) !== 0;
        this.header = {
          magic,
          version,
          flags,
          width: this.readU16(),
          height: this.readU16(),
          frameRateNum: this.readU16(),
          frameRateDen: this.readU16(),
          totalFrames: this.readU32(),
          audioChannels: this.readU8(),
          audioRate: this.readU8() << 16 | this.readU8() << 8 | this.readU8(),
          colorspace: this.readU8()
        };
        if (this.header.width === 0 || this.header.height === 0 || this.header.width > QOV_MAX_DIMENSION || this.header.height > QOV_MAX_DIMENSION || this.header.width * this.header.height > QOV_MAX_PIXELS) {
          throw new Error(`Invalid frame dimensions: ${this.header.width}x${this.header.height}`);
        }
        if (this.header.frameRateDen === 0) {
          throw new Error("Invalid frame rate: denominator is 0");
        }
        const quality = this.readU8();
        if (isLossyMode) {
          this.header.quality = quality;
        }
        if (isLossyVersion) {
          this.header.yQuantBase = this.readU8();
          this.header.uvQuantBase = this.readU8();
          this.header.temporalThresh = this.readU8();
          this.header.dctQpBase = this.readU8();
          this.pos += 4;
        }
        if (isLossyMode) {
          console.log(`[Decoder] Lossy mode: quality=${quality}, yQuant=${this.header.yQuantBase}, uvQuant=${this.header.uvQuantBase}, temporal=${this.header.temporalThresh}`);
        }
        this.headerSize = isLossyVersion ? 32 : 24;
        const cs = this.header.colorspace;
        this.isYuvMode = cs >= QOV_COLORSPACE_YUV420 && cs <= QOV_COLORSPACE_YUVA420;
        this.hasYuvAlpha = (this.header.flags & QOV_FLAG_HAS_ALPHA) !== 0 || cs === QOV_COLORSPACE_YUVA420;
        console.log(`[Decoder] Colorspace: 0x${cs.toString(16)}, YUV mode: ${this.isYuvMode}, Has alpha: ${this.hasYuvAlpha}`);
        const pixelCount = this.header.width * this.header.height * 4;
        this.prevFrame = new Uint8ClampedArray(pixelCount);
        this.currFrame = new Uint8ClampedArray(pixelCount);
        for (let i = 3; i < pixelCount; i += 4) {
          this.prevFrame[i] = 255;
          this.currFrame[i] = 255;
        }
        if (this.isYuvMode) {
          const { width, height } = this.header;
          const ySize = width * height;
          const { w: uvW, h: uvH } = chromaPlaneDims(cs, width, height);
          const uvSize = uvW * uvH;
          this.prevYPlane = new Uint8Array(ySize);
          this.prevUPlane = new Uint8Array(uvSize);
          this.prevVPlane = new Uint8Array(uvSize);
          this.currYPlane = new Uint8Array(ySize);
          this.currUPlane = new Uint8Array(uvSize);
          this.currVPlane = new Uint8Array(uvSize);
          if (this.hasYuvAlpha) {
            this.prevAPlane = new Uint8Array(ySize);
            this.currAPlane = new Uint8Array(ySize);
          }
        }
        return this.header;
      }
      readChunkHeader() {
        const chunkType = this.readU8();
        const chunkFlags = this.readU8();
        const chunkSize = this.readU32();
        const timestamp = this.readU32();
        let uncompressedSize;
        if (chunkHasSizePrefix(chunkFlags)) {
          uncompressedSize = this.readU32();
        }
        return { chunkType, chunkFlags, chunkSize, timestamp, uncompressedSize };
      }
      decodeKeyframeData(chunkSize) {
        const dataEnd = this.pos + chunkSize - 8;
        const pixelCount = this.header.width * this.header.height;
        let px = 0;
        this.resetIndex();
        this.prevPixel = { r: 0, g: 0, b: 0, a: 255 };
        while (px < pixelCount && this.pos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 254) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
          } else if (b1 === 255) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
            this.prevPixel.a = this.readU8();
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            this.prevPixel = { ...this.index[idx] };
          } else if ((b1 & 192) === 64) {
            this.prevPixel.r = this.prevPixel.r + (b1 >> 4 & 3) - 2 & 255;
            this.prevPixel.g = this.prevPixel.g + (b1 >> 2 & 3) - 2 & 255;
            this.prevPixel.b = this.prevPixel.b + (b1 & 3) - 2 & 255;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.prevPixel.r = this.prevPixel.r + dg + dr_dg & 255;
            this.prevPixel.g = this.prevPixel.g + dg & 255;
            this.prevPixel.b = this.prevPixel.b + dg + db_dg & 255;
          } else if ((b1 & 192) === 192) {
            const run = (b1 & 63) + 1;
            for (let i = 0; i < run && px < pixelCount; i++) {
              const offset2 = px * 4;
              this.currFrame[offset2] = this.prevPixel.r;
              this.currFrame[offset2 + 1] = this.prevPixel.g;
              this.currFrame[offset2 + 2] = this.prevPixel.b;
              this.currFrame[offset2 + 3] = this.prevPixel.a;
              px++;
            }
            continue;
          }
          this.index[this.colorHash(this.prevPixel)] = { ...this.prevPixel };
          const offset = px * 4;
          this.currFrame[offset] = this.prevPixel.r;
          this.currFrame[offset + 1] = this.prevPixel.g;
          this.currFrame[offset + 2] = this.prevPixel.b;
          this.currFrame[offset + 3] = this.prevPixel.a;
          px++;
        }
        if (px < pixelCount) {
          console.warn(`[Decoder] Keyframe incomplete: decoded ${px}/${pixelCount} pixels, pos=${this.pos}, dataEnd=${dataEnd}`);
        }
        this.pos = this.pos + (dataEnd - this.pos) + 8;
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return px === pixelCount;
      }
      // Decode RGB keyframe from decompressed buffer
      decodeKeyframeDataFromBuffer(uncompressedSize) {
        const dataEnd = uncompressedSize - 8;
        const pixelCount = this.header.width * this.header.height;
        let px = 0;
        this.resetIndex();
        this.prevPixel = { r: 0, g: 0, b: 0, a: 255 };
        while (px < pixelCount && this.activePos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 254) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
          } else if (b1 === 255) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
            this.prevPixel.a = this.readU8();
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            this.prevPixel = { ...this.index[idx] };
          } else if ((b1 & 192) === 64) {
            this.prevPixel.r = this.prevPixel.r + (b1 >> 4 & 3) - 2 & 255;
            this.prevPixel.g = this.prevPixel.g + (b1 >> 2 & 3) - 2 & 255;
            this.prevPixel.b = this.prevPixel.b + (b1 & 3) - 2 & 255;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.prevPixel.r = this.prevPixel.r + dg + dr_dg & 255;
            this.prevPixel.g = this.prevPixel.g + dg & 255;
            this.prevPixel.b = this.prevPixel.b + dg + db_dg & 255;
          } else if ((b1 & 192) === 192) {
            const run = (b1 & 63) + 1;
            for (let i = 0; i < run && px < pixelCount; i++) {
              const offset2 = px * 4;
              this.currFrame[offset2] = this.prevPixel.r;
              this.currFrame[offset2 + 1] = this.prevPixel.g;
              this.currFrame[offset2 + 2] = this.prevPixel.b;
              this.currFrame[offset2 + 3] = this.prevPixel.a;
              px++;
            }
            continue;
          }
          this.index[this.colorHash(this.prevPixel)] = { ...this.prevPixel };
          const offset = px * 4;
          this.currFrame[offset] = this.prevPixel.r;
          this.currFrame[offset + 1] = this.prevPixel.g;
          this.currFrame[offset + 2] = this.prevPixel.b;
          this.currFrame[offset + 3] = this.prevPixel.a;
          px++;
        }
        if (px < pixelCount) {
          console.warn(`[Decoder] Keyframe incomplete: decoded ${px}/${pixelCount} pixels, activePos=${this.activePos}, dataEnd=${dataEnd}`);
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return px === pixelCount;
      }
      // Decode a single YUV plane for keyframe
      decodeYuvPlaneKeyframe(plane, size) {
        let prevVal = 0;
        const index = new Array(64).fill(-1);
        let px = 0;
        while (px < size) {
          const b1 = this.readU8();
          if ((b1 & 192) === 192 && b1 < 254) {
            const run = (b1 & 63) + 1;
            for (let i = 0; i < run && px < size; i++) {
              plane[px++] = prevVal;
            }
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            prevVal = index[idx];
            if (prevVal === -1) {
              console.error(`[Decoder] YUV keyframe: INDEX(${idx}) read from uninitialized slot! px=${px}, size=${size}`);
              prevVal = 128;
            }
            plane[px++] = prevVal;
            index[idx] = prevVal;
          } else if ((b1 & 192) === 64) {
            const d = (b1 & 15) - 8;
            prevVal = prevVal + d & 255;
            const idx = prevVal * 3 % 64;
            index[idx] = prevVal;
            plane[px++] = prevVal;
          } else if ((b1 & 192) === 128) {
            const d = (b1 & 63) - 32;
            prevVal = prevVal + d & 255;
            const idx = prevVal * 3 % 64;
            index[idx] = prevVal;
            plane[px++] = prevVal;
          } else if (b1 === 254) {
            prevVal = this.readU8();
            const idx = prevVal * 3 % 64;
            index[idx] = prevVal;
            plane[px++] = prevVal;
          } else {
            console.warn(`[Decoder] Unknown YUV keyframe opcode: 0x${b1.toString(16)} at px=${px}`);
            break;
          }
        }
        return px;
      }
      // Decode a single YUV plane for P-frame (temporal)
      decodeYuvPlanePFrame(plane, prevPlane, size) {
        const index = new Array(64).fill(-1);
        let px = 0;
        const startPos = this.pos;
        plane.set(prevPlane);
        while (px < size) {
          const b1 = this.readU8();
          if (b1 === 0) {
            const skip = this.readU16();
            px += skip;
          } else if ((b1 & 192) === 192 && b1 < 254) {
            const skip = (b1 & 63) + 1;
            px += skip;
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            if (index[idx] === -1) {
              console.error(`[Decoder] YUV P-frame: INDEX(${idx}) read from uninitialized slot! px=${px}, size=${size}`);
              plane[px++] = 128;
            } else {
              plane[px++] = index[idx];
            }
          } else if (b1 === QOV_OP_SKIP_SIMILAR || b1 === QOV_OP_SKIP_SIMILAR_LONG) {
            const count = b1 === QOV_OP_SKIP_SIMILAR ? this.readU8() : this.readU16();
            this.readU8();
            for (let i = 0; i < count && px < size; i++) {
              plane[px] = prevPlane[px];
              px++;
            }
          } else if ((b1 & 192) === 64) {
            const d = (b1 & 15) - 8;
            plane[px] = prevPlane[px] + d & 255;
            const idx = plane[px] * 3 % 64;
            index[idx] = plane[px];
            px++;
          } else if ((b1 & 192) === 128) {
            const d = (b1 & 63) - 32;
            plane[px] = prevPlane[px] + d & 255;
            const idx = plane[px] * 3 % 64;
            index[idx] = plane[px];
            px++;
          } else if (b1 === 254) {
            plane[px] = this.readU8();
            const idx = plane[px] * 3 % 64;
            index[idx] = plane[px];
            px++;
          } else {
            console.warn(`[Decoder] Unknown YUV P-frame opcode: 0x${b1.toString(16)} at px=${px}`);
            break;
          }
        }
        return this.pos - startPos;
      }
      // Convert YUV planes to RGBA frame
      yuvPlanesToRgba() {
        if (!this.currYPlane || !this.currUPlane || !this.currVPlane) return;
        const { width, height, colorspace } = this.header;
        const aPlane = this.hasYuvAlpha ? this.currAPlane : null;
        let pixels;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          pixels = yuv420PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          pixels = yuv422PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        } else {
          pixels = yuv444PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        }
        this.currFrame.set(pixels);
      }
      // Decode YUV keyframe
      decodeYuvKeyframeData(chunkSize) {
        const dataEnd = this.pos + chunkSize - 8;
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        let uvSize;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          uvSize = Math.ceil(width / 2) * Math.ceil(height / 2);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          uvSize = Math.ceil(width / 2) * height;
        } else {
          uvSize = ySize;
        }
        this.decodeYuvPlaneKeyframe(this.currYPlane, ySize);
        this.decodeYuvPlaneKeyframe(this.currUPlane, uvSize);
        this.decodeYuvPlaneKeyframe(this.currVPlane, uvSize);
        if (this.hasYuvAlpha && this.currAPlane) {
          this.decodeYuvPlaneKeyframe(this.currAPlane, ySize);
        }
        this.pos = dataEnd + 8;
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return true;
      }
      // Decode YUV keyframe from decompressed buffer
      decodeYuvKeyframeDataFromBuffer(_uncompressedSize) {
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        let uvSize;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          uvSize = Math.ceil(width / 2) * Math.ceil(height / 2);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          uvSize = Math.ceil(width / 2) * height;
        } else {
          uvSize = ySize;
        }
        this.decodeYuvPlaneKeyframe(this.currYPlane, ySize);
        this.decodeYuvPlaneKeyframe(this.currUPlane, uvSize);
        this.decodeYuvPlaneKeyframe(this.currVPlane, uvSize);
        if (this.hasYuvAlpha && this.currAPlane) {
          this.decodeYuvPlaneKeyframe(this.currAPlane, ySize);
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return true;
      }
      // Decode YUV P-frame
      decodeYuvPFrameData(chunkSize, hasMotion) {
        const dataEnd = this.pos + chunkSize - 8;
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        const uvSize = uvW * uvH;
        const mv = hasMotion ? parseMvBlock(this.readU8.bind(this), width, height) : null;
        let refY = this.prevYPlane, refU = this.prevUPlane, refV = this.prevVPlane, refA = this.prevAPlane;
        if (mv) {
          const cm = chromaMotionParams(colorspace);
          refY = new Uint8Array(ySize);
          compensatePlane(this.prevYPlane, width, height, mv, refY, 1, 1, 0, 0);
          refU = new Uint8Array(uvSize);
          compensatePlane(this.prevUPlane, uvW, uvH, mv, refU, cm.sx, cm.sy, cm.shx, cm.shy);
          refV = new Uint8Array(uvSize);
          compensatePlane(this.prevVPlane, uvW, uvH, mv, refV, cm.sx, cm.sy, cm.shx, cm.shy);
          if (this.hasYuvAlpha && this.prevAPlane) {
            refA = new Uint8Array(ySize);
            compensatePlane(this.prevAPlane, width, height, mv, refA, 1, 1, 0, 0);
          }
        }
        this.decodeYuvPlanePFrame(this.currYPlane, refY, ySize);
        this.decodeYuvPlanePFrame(this.currUPlane, refU, uvSize);
        this.decodeYuvPlanePFrame(this.currVPlane, refV, uvSize);
        if (this.hasYuvAlpha && this.currAPlane && refA) {
          this.decodeYuvPlanePFrame(this.currAPlane, refA, ySize);
        }
        this.pos = dataEnd + 8;
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return true;
      }
      // Decode YUV P-frame from decompressed buffer
      decodeYuvPFrameDataFromBuffer(_uncompressedSize, hasMotion) {
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        const uvSize = uvW * uvH;
        const mv = hasMotion ? parseMvBlock(this.readU8.bind(this), width, height) : null;
        let refY = this.prevYPlane, refU = this.prevUPlane, refV = this.prevVPlane, refA = this.prevAPlane;
        if (mv) {
          const cm = chromaMotionParams(colorspace);
          refY = new Uint8Array(ySize);
          compensatePlane(this.prevYPlane, width, height, mv, refY, 1, 1, 0, 0);
          refU = new Uint8Array(uvSize);
          compensatePlane(this.prevUPlane, uvW, uvH, mv, refU, cm.sx, cm.sy, cm.shx, cm.shy);
          refV = new Uint8Array(uvSize);
          compensatePlane(this.prevVPlane, uvW, uvH, mv, refV, cm.sx, cm.sy, cm.shx, cm.shy);
          if (this.hasYuvAlpha && this.prevAPlane) {
            refA = new Uint8Array(ySize);
            compensatePlane(this.prevAPlane, width, height, mv, refA, 1, 1, 0, 0);
          }
        }
        this.decodeYuvPlanePFrame(this.currYPlane, refY, ySize);
        this.decodeYuvPlanePFrame(this.currUPlane, refU, uvSize);
        this.decodeYuvPlanePFrame(this.currVPlane, refV, uvSize);
        if (this.hasYuvAlpha && this.currAPlane && refA) {
          this.decodeYuvPlanePFrame(this.currAPlane, refA, ySize);
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return true;
      }
      decodePFrameData(chunkSize, hasMotion) {
        const dataEnd = this.pos + chunkSize - 8;
        const pixelCount = this.header.width * this.header.height;
        if (hasMotion) {
          const mv = parseMvBlock(this.readU8.bind(this), this.header.width, this.header.height);
          compensateFrame(this.prevFrame, this.header.width, this.header.height, mv, this.currFrame);
        } else {
          this.currFrame.set(this.prevFrame);
        }
        let px = 0;
        let indexOpcodeCount = 0;
        while (px < pixelCount && this.pos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 0) {
            const skip = this.readU16();
            px += skip;
          } else if ((b1 & 192) === 192 && b1 < 254) {
            const skip = (b1 & 63) + 1;
            px += skip;
          } else if (b1 === QOV_OP_SKIP_SIMILAR || b1 === QOV_OP_SKIP_SIMILAR_LONG) {
            const count = b1 === QOV_OP_SKIP_SIMILAR ? this.readU8() : this.readU16();
            this.readU8();
            for (let i = 0; i < count && px < pixelCount; i++) {
              const offset = px * 4;
              this.currFrame[offset] = this.prevFrame[offset];
              this.currFrame[offset + 1] = this.prevFrame[offset + 1];
              this.currFrame[offset + 2] = this.prevFrame[offset + 2];
              this.currFrame[offset + 3] = this.prevFrame[offset + 3];
              px++;
            }
          } else if ((b1 & 192) === 64) {
            const offset = px * 4;
            this.currFrame[offset] = this.currFrame[offset] + (b1 >> 4 & 3) - 2 & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + (b1 >> 2 & 3) - 2 & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + (b1 & 3) - 2 & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const offset = px * 4;
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.currFrame[offset] = this.currFrame[offset] + dg + dr_dg & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + dg & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + dg + db_dg & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            const c = this.index[idx];
            const offset = px * 4;
            this.currFrame[offset] = c.r;
            this.currFrame[offset + 1] = c.g;
            this.currFrame[offset + 2] = c.b;
            this.currFrame[offset + 3] = c.a;
            indexOpcodeCount++;
            px++;
          } else if (b1 === 254) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if (b1 === 255) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            this.currFrame[offset + 3] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          }
        }
        if (indexOpcodeCount > 0) {
          console.warn(`[Decoder] P-frame had ${indexOpcodeCount} unexpected INDEX opcodes (encoder bug or data corruption)`);
        }
        this.pos = this.pos + (dataEnd - this.pos) + 8;
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        this.frameCount++;
        return true;
      }
      // Decode RGB P-frame from decompressed buffer
      decodePFrameDataFromBuffer(uncompressedSize, hasMotion) {
        const dataEnd = uncompressedSize - 8;
        const pixelCount = this.header.width * this.header.height;
        if (hasMotion) {
          const mv = parseMvBlock(this.readU8.bind(this), this.header.width, this.header.height);
          compensateFrame(this.prevFrame, this.header.width, this.header.height, mv, this.currFrame);
        } else {
          this.currFrame.set(this.prevFrame);
        }
        let px = 0;
        while (px < pixelCount && this.activePos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 0) {
            const skip = this.readU16();
            px += skip;
          } else if ((b1 & 192) === 192 && b1 < 254) {
            const skip = (b1 & 63) + 1;
            px += skip;
          } else if (b1 === QOV_OP_SKIP_SIMILAR || b1 === QOV_OP_SKIP_SIMILAR_LONG) {
            const count = b1 === QOV_OP_SKIP_SIMILAR ? this.readU8() : this.readU16();
            this.readU8();
            for (let i = 0; i < count && px < pixelCount; i++) {
              const offset = px * 4;
              this.currFrame[offset] = this.prevFrame[offset];
              this.currFrame[offset + 1] = this.prevFrame[offset + 1];
              this.currFrame[offset + 2] = this.prevFrame[offset + 2];
              this.currFrame[offset + 3] = this.prevFrame[offset + 3];
              px++;
            }
          } else if ((b1 & 192) === 64) {
            const offset = px * 4;
            this.currFrame[offset] = this.currFrame[offset] + (b1 >> 4 & 3) - 2 & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + (b1 >> 2 & 3) - 2 & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + (b1 & 3) - 2 & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const offset = px * 4;
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.currFrame[offset] = this.currFrame[offset] + dg + dr_dg & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + dg & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + dg + db_dg & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            const c = this.index[idx];
            const offset = px * 4;
            this.currFrame[offset] = c.r;
            this.currFrame[offset + 1] = c.g;
            this.currFrame[offset + 2] = c.b;
            this.currFrame[offset + 3] = c.a;
            px++;
          } else if (b1 === 254) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if (b1 === 255) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            this.currFrame[offset + 3] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          }
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
        return true;
      }
      decodeYuvPFrameDataDct(chunkSize, hasMotion, hasBand, eg, structured = false) {
        const dataEnd = this.pos + chunkSize;
        const band = hasBand ? this.readU8() : -1;
        const mv = hasMotion ? parseMvBlock(this.readU8.bind(this), this.header.width, this.header.height) : null;
        this.decodeYuvPFrameDataDctCore(mv, band, eg, structured);
        this.pos = dataEnd;
        return true;
      }
      decodeYuvKeyframeDataDct(chunkSize, eg) {
        const dataEnd = this.pos + chunkSize;
        this.decodeYuvKeyframeDataDctCore(eg);
        this.pos = dataEnd;
        return true;
      }
      decodeYuvKeyframeDataDctFromBuffer(eg) {
        this.decodeYuvKeyframeDataDctCore(eg);
        return true;
      }
      // Intra DCT keyframe (spec §3.4.3): no reference, raster-order
      // reconstruction with DC prediction
      decodeYuvKeyframeDataDctCore(eg) {
        const { width, height, colorspace } = this.header;
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        const qpBase = this.header.dctQpBase || 20;
        const readU8 = this.readU8.bind(this);
        const blockBuf = new Float32Array(64);
        decodeIntraPlaneDctInto(readU8, this.currYPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, eg);
        decodeIntraPlaneDctInto(readU8, this.currUPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, eg);
        decodeIntraPlaneDctInto(readU8, this.currVPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, eg);
        if (this.hasYuvAlpha && this.currAPlane) {
          decodeIntraPlaneDctInto(readU8, this.currAPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, eg);
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
      }
      decodeYuvPFrameDataDctFromBuffer(_uncompressedSize, hasMotion, hasBand, eg, structured = false) {
        const band = hasBand ? this.readU8() : -1;
        const mv = hasMotion ? parseMvBlock(this.readU8.bind(this), this.header.width, this.header.height) : null;
        this.decodeYuvPFrameDataDctCore(mv, band, eg, structured);
        return true;
      }
      decodeYuvPFrameDataDctCore(mv, band, eg, structured = false) {
        const { width, height, colorspace } = this.header;
        const yW = width;
        const yH = height;
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        const rowsY = Math.ceil(height / 8);
        const rowsC = Math.ceil(uvH / 8);
        const yr0 = band < 0 ? -1 : Math.floor(rowsY * band / QOV_INTRA_REFRESH_BANDS);
        const yr1 = band < 0 ? -1 : Math.floor(rowsY * (band + 1) / QOV_INTRA_REFRESH_BANDS);
        const cr0 = band < 0 ? -1 : Math.floor(rowsC * band / QOV_INTRA_REFRESH_BANDS);
        const cr1 = band < 0 ? -1 : Math.floor(rowsC * (band + 1) / QOV_INTRA_REFRESH_BANDS);
        if (mv) {
          const cm = chromaMotionParams(colorspace);
          compensatePlane(this.prevYPlane, width, height, mv, this.currYPlane, 1, 1, 0, 0);
          compensatePlane(this.prevUPlane, uvW, uvH, mv, this.currUPlane, cm.sx, cm.sy, cm.shx, cm.shy);
          compensatePlane(this.prevVPlane, uvW, uvH, mv, this.currVPlane, cm.sx, cm.sy, cm.shx, cm.shy);
          if (this.hasYuvAlpha) compensatePlane(this.prevAPlane, width, height, mv, this.currAPlane, 1, 1, 0, 0);
        } else {
          this.currYPlane.set(this.prevYPlane);
          this.currUPlane.set(this.prevUPlane);
          this.currVPlane.set(this.prevVPlane);
          if (this.hasYuvAlpha) this.currAPlane.set(this.prevAPlane);
        }
        const blockBuf = new Float32Array(64);
        this.decodePlaneDct(this.currYPlane, yW, yH, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, blockBuf, yr0, yr1, eg, structured);
        this.decodePlaneDct(this.currUPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, blockBuf, cr0, cr1, eg, structured);
        this.decodePlaneDct(this.currVPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, blockBuf, cr0, cr1, eg, structured);
        if (this.hasYuvAlpha && this.currAPlane && this.prevAPlane) {
          this.decodePlaneDct(this.currAPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, blockBuf, yr0, yr1, eg, structured);
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        const tmp = this.prevFrame;
        this.prevFrame = this.currFrame;
        this.currFrame = tmp;
      }
      decodePlaneDct(plane, w, h, quant, opType, blockBuf, bandR0 = -1, bandR1 = -1, eg = false, structured = false) {
        const qpBase = this.header.dctQpBase || 20;
        decodePlaneDctInto(this.readU8.bind(this), plane, w, h, quant, opType, qpBase, blockBuf, bandR0, bandR1, eg, structured);
      }
      *decodeFrames() {
        if (!this.header) {
          this.decodeHeader();
        }
        this.pos = this.headerSize;
        let frameNumber = 0;
        console.log(`[Decoder] Starting frame decode at pos ${this.pos}, file length: ${this.data.length}`);
        while (this.pos < this.data.length) {
          const chunkHeader = this.readChunkHeader();
          if (this.pos + chunkHeader.chunkSize > this.data.length) {
            console.error(`[Decoder] Chunk size ${chunkHeader.chunkSize} exceeds remaining data (${this.data.length - this.pos} bytes left)`);
            break;
          }
          switch (chunkHeader.chunkType) {
            case QOV_CHUNK_SYNC:
              this.pos += chunkHeader.chunkSize;
              break;
            case QOV_CHUNK_KEYFRAME: {
              const isYuvChunk = (chunkHeader.chunkFlags & 1) !== 0;
              const isCompressed = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_COMPRESSED) !== 0;
              const isRange = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_RANGE) !== 0;
              const isDctKeyframe = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_DCT_BLOCKS) !== 0;
              let effectiveChunkSize = chunkHeader.chunkSize;
              if (isCompressed || isRange) {
                effectiveChunkSize -= 4;
                const compressedData = this.data.subarray(this.pos, this.pos + effectiveChunkSize);
                this.pos += effectiveChunkSize;
                const decompressedData = isRange ? rangeDecode(compressedData, chunkHeader.uncompressedSize) : lz4Decompress(compressedData, chunkHeader.uncompressedSize);
                this.setActiveData(decompressedData);
                if (isYuvChunk || this.isYuvMode) {
                  if (isDctKeyframe) {
                    this.decodeYuvKeyframeDataDctFromBuffer(
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0
                    );
                  } else {
                    this.decodeYuvKeyframeDataFromBuffer(chunkHeader.uncompressedSize);
                  }
                } else {
                  this.decodeKeyframeDataFromBuffer(chunkHeader.uncompressedSize);
                }
                this.setActiveData(null);
              } else {
                if (isYuvChunk || this.isYuvMode) {
                  if (isDctKeyframe) {
                    this.decodeYuvKeyframeDataDct(
                      chunkHeader.chunkSize,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0
                    );
                  } else {
                    this.decodeYuvKeyframeData(chunkHeader.chunkSize);
                  }
                } else {
                  this.decodeKeyframeData(chunkHeader.chunkSize);
                }
              }
              yield {
                pixels: new Uint8ClampedArray(this.prevFrame),
                timestamp: chunkHeader.timestamp,
                isKeyframe: true,
                frameNumber: frameNumber++
              };
              break;
            }
            case QOV_CHUNK_PFRAME: {
              const isYuvChunk = (chunkHeader.chunkFlags & 1) !== 0;
              const isCompressed = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_COMPRESSED) !== 0;
              const isRange = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_RANGE) !== 0;
              const isDctBlocks = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_DCT_BLOCKS) !== 0;
              const hasMotion = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_MOTION) !== 0;
              let effectiveChunkSize = chunkHeader.chunkSize;
              if (isCompressed || isRange) {
                effectiveChunkSize -= 4;
                const compressedData = this.data.subarray(this.pos, this.pos + effectiveChunkSize);
                this.pos += effectiveChunkSize;
                const decompressedData = isRange ? rangeDecode(compressedData, chunkHeader.uncompressedSize) : lz4Decompress(compressedData, chunkHeader.uncompressedSize);
                this.setActiveData(decompressedData);
                if (isYuvChunk || this.isYuvMode) {
                  if (isDctBlocks) {
                    this.decodeYuvPFrameDataDctFromBuffer(
                      chunkHeader.uncompressedSize,
                      hasMotion,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_REFRESH_BAND) !== 0,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_STRUCTURED) !== 0
                    );
                  } else {
                    this.decodeYuvPFrameDataFromBuffer(chunkHeader.uncompressedSize, hasMotion);
                  }
                } else {
                  this.decodePFrameDataFromBuffer(chunkHeader.uncompressedSize, hasMotion);
                }
                this.setActiveData(null);
              } else {
                if (isYuvChunk || this.isYuvMode) {
                  if (isDctBlocks) {
                    this.decodeYuvPFrameDataDct(
                      chunkHeader.chunkSize,
                      hasMotion,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_REFRESH_BAND) !== 0,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0,
                      (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_STRUCTURED) !== 0
                    );
                  } else {
                    this.decodeYuvPFrameData(chunkHeader.chunkSize, hasMotion);
                  }
                } else {
                  this.decodePFrameData(chunkHeader.chunkSize, hasMotion);
                }
              }
              yield {
                pixels: new Uint8ClampedArray(this.prevFrame),
                timestamp: chunkHeader.timestamp,
                isKeyframe: false,
                frameNumber: frameNumber++
              };
              break;
            }
            case QOV_CHUNK_BFRAME:
              this.pos += chunkHeader.chunkSize;
              break;
            case QOV_CHUNK_AUDIO: {
              if (chunkHeader.chunkFlags !== 0) {
                this.pos += chunkHeader.chunkSize;
                break;
              }
              const audioData = this.data.subarray(this.pos, this.pos + chunkHeader.chunkSize);
              const result = this.qoaDecoder.decodeFrame(audioData);
              this.pos += chunkHeader.chunkSize;
              if (result) {
                yield {
                  samples: result.samples,
                  channels: result.header.channels,
                  sampleRate: result.header.samplerate,
                  timestamp: chunkHeader.timestamp
                };
              }
              break;
            }
            case QOV_CHUNK_INDEX:
              this.pos += chunkHeader.chunkSize;
              break;
            case QOV_CHUNK_END:
              console.log(`[Decoder] Reached END chunk, total frames: ${frameNumber}`);
              return;
            default:
              console.warn(`[Decoder] Unknown chunk type: 0x${chunkHeader.chunkType.toString(16)}`);
              this.pos += chunkHeader.chunkSize;
              break;
          }
        }
        console.log(`[Decoder] Finished, decoded ${frameNumber} frames`);
      }
      getFileStats() {
        if (!this.header) {
          this.decodeHeader();
        }
        const chunks = [];
        const keyframeIndices = [];
        const indexTable = [];
        let frameIndex = 0;
        let lastTimestamp = 0;
        this.pos = this.headerSize;
        while (this.pos < this.data.length) {
          const offset = this.pos;
          const headerSize = 10;
          if (this.pos + headerSize > this.data.length) {
            console.warn(`[Decoder] Not enough bytes for chunk header at pos ${this.pos}`);
            break;
          }
          const chunkHeader = this.readChunkHeader();
          if (chunkHeader.chunkType === void 0) {
            console.warn(`[Decoder] Invalid chunk header at pos ${offset}, stopping scan`);
            break;
          }
          const isCompressed = (chunkHeader.chunkFlags & QOV_CHUNK_FLAG_COMPRESSED) !== 0;
          const hasSizePrefix = chunkHasSizePrefix(chunkHeader.chunkFlags);
          const chunkInfo = {
            type: chunkHeader.chunkType,
            typeName: getChunkTypeName(chunkHeader.chunkType),
            offset,
            size: chunkHeader.chunkSize + headerSize,
            timestamp: chunkHeader.timestamp,
            isKeyframe: chunkHeader.chunkType === QOV_CHUNK_KEYFRAME,
            isCompressed,
            uncompressedSize: hasSizePrefix ? chunkHeader.uncompressedSize : void 0
          };
          chunks.push(chunkInfo);
          if (chunkHeader.chunkType === QOV_CHUNK_KEYFRAME) {
            keyframeIndices.push(frameIndex);
            frameIndex++;
          } else if (chunkHeader.chunkType === QOV_CHUNK_PFRAME || chunkHeader.chunkType === QOV_CHUNK_BFRAME) {
            frameIndex++;
          }
          if (chunkHeader.timestamp > lastTimestamp) {
            lastTimestamp = chunkHeader.timestamp;
          }
          if (chunkHeader.chunkType === QOV_CHUNK_INDEX) {
            const entryCount = this.readU32();
            for (let i = 0; i < entryCount; i++) {
              const frameNum = this.readU32();
              const offsetHigh = this.readU32();
              const offsetLow = this.readU32();
              const timestamp = this.readU32();
              indexTable.push({
                frameNum,
                fileOffset: BigInt(offsetHigh) << 32n | BigInt(offsetLow),
                timestamp
              });
            }
          } else if (chunkHeader.chunkType === QOV_CHUNK_END) {
            break;
          } else {
            this.pos += hasSizePrefix ? chunkHeader.chunkSize - 4 : chunkHeader.chunkSize;
          }
        }
        return {
          header: this.header,
          fileSize: this.data.length,
          chunks,
          keyframeIndices,
          indexTable,
          duration: lastTimestamp
        };
      }
      getHeader() {
        if (!this.header) {
          this.decodeHeader();
        }
        return this.header;
      }
    };
  }
});

// ../../packages/qov/src/qov-streaming.ts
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
function phantom() {
  return {
    packets: [],
    packetSeq: [],
    receivedCount: 0,
    fragmentCount: 0,
    createdAt: nowMs(),
    isAudio: false,
    isBatch: false,
    parities: []
  };
}
function splitBatch(body) {
  const chunks = [];
  let off = 0;
  while (off + 2 <= body.length) {
    const len = body[off] << 8 | body[off + 1];
    if (off + 2 + len > body.length) break;
    chunks.push(body.subarray(off + 2, off + 2 + len));
    off += 2 + len;
  }
  return chunks;
}
function assembleChunk(frame) {
  let total = 0;
  for (let i = 0; i < frame.fragmentCount; i++) {
    const p = frame.packets[i];
    total += parsePacketHeader(p).payloadSize;
  }
  const chunk = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < frame.fragmentCount; i++) {
    const p = frame.packets[i];
    const size = parsePacketHeader(p).payloadSize;
    chunk.set(p.subarray(QOVP_HEADER_SIZE, QOVP_HEADER_SIZE + size), offset);
    offset += size;
  }
  return chunk;
}
function nowMs() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
var QOVP_MAGIC, QOVP_VERSION, QOVP_HEADER_SIZE, QOV_S_MAX_PACKET, QOV_S_MAX_FRAGMENT, QovPacketType, QovStreamSender, QovStreamReceiver;
var init_qov_streaming = __esm({
  "../../packages/qov/src/qov-streaming.ts"() {
    "use strict";
    QOVP_MAGIC = 1364153936;
    QOVP_VERSION = 2;
    QOVP_HEADER_SIZE = 20;
    QOV_S_MAX_PACKET = 1200;
    QOV_S_MAX_FRAGMENT = QOV_S_MAX_PACKET - QOVP_HEADER_SIZE;
    QovPacketType = /* @__PURE__ */ ((QovPacketType2) => {
      QovPacketType2[QovPacketType2["Video"] = 0] = "Video";
      QovPacketType2[QovPacketType2["Audio"] = 1] = "Audio";
      QovPacketType2[QovPacketType2["Fec"] = 2] = "Fec";
      QovPacketType2[QovPacketType2["AudioBatch"] = 3] = "AudioBatch";
      QovPacketType2[QovPacketType2["KeepAlive"] = 240] = "KeepAlive";
      return QovPacketType2;
    })(QovPacketType || {});
    QovStreamSender = class {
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
    QovStreamReceiver = class {
      onChunk;
      onFrameDropped;
      sendControl;
      _frameIntervalMs;
      deadlineCapMs;
      reportIntervalMs;
      pending = /* @__PURE__ */ new Map();
      // video + audio share the sender's frame_id space; all media delivers in
      // frame_id order (spec section 4: audio is independent, but both halves of
      // one sender interleave ids, so ordering them together is well-defined)
      completedMedia = /* @__PURE__ */ new Map();
      receivedSeq = /* @__PURE__ */ new Set();
      seqOrder = [];
      seqWindow = 4096;
      nackPending = /* @__PURE__ */ new Set();
      nextMediaFrameId = 0;
      mediaInit = false;
      resolvedUpTo = 0;
      highestSeq = 0;
      contiguous = 0;
      contiguousMark = 0;
      seqInit = false;
      sweepTimer = null;
      controlTimer = null;
      lastPingAt = 0;
      lastReportAt = 0;
      framesDelivered = 0;
      framesDropped = 0;
      fecRecoveries = 0;
      nackSent = 0;
      lastRttMs = -1;
      lastReportLoss = 0;
      constructor(onChunk, sendControl, opts = {}) {
        this.onChunk = onChunk;
        this.sendControl = sendControl;
        this._frameIntervalMs = opts.frameIntervalMs ?? 100;
        this.deadlineCapMs = opts.deadlineCapMs ?? 100;
        this.reportIntervalMs = opts.reportIntervalMs ?? 500;
        this.onFrameDropped = () => {
        };
      }
      get frameIntervalMs() {
        return this._frameIntervalMs;
      }
      setFrameIntervalMs(ms) {
        this._frameIntervalMs = Math.min(Math.max(ms, 1), 1e3);
      }
      start() {
        this.stop();
        this.sweepTimer = setInterval(() => this.sweepDeadlines(), 5);
        this.controlTimer = setInterval(() => this.controlTick(), 250);
      }
      stop() {
        if (this.sweepTimer) {
          clearInterval(this.sweepTimer);
          this.sweepTimer = null;
        }
        if (this.controlTimer) {
          clearInterval(this.controlTimer);
          this.controlTimer = null;
        }
      }
      // Discard all transport state (reassembly, watermarks, seq tracking) while
      // keeping the timers and the cumulative stat counters. Call when the peer
      // restarts its session: frame_id/seq spaces start over, so the old
      // watermarks would reject every new packet as late. Decoded-picture state
      // lives elsewhere (the streaming decoder) and survives this.
      reset() {
        this.pending.clear();
        this.completedMedia.clear();
        this.receivedSeq.clear();
        this.seqOrder.length = 0;
        this.nackPending.clear();
        this.nextMediaFrameId = 0;
        this.mediaInit = false;
        this.resolvedUpTo = 0;
        this.highestSeq = 0;
        this.contiguous = 0;
        this.contiguousMark = 0;
        this.seqInit = false;
      }
      deadline() {
        return Math.min(this.frameIntervalMs, this.deadlineCapMs);
      }
      handlePacket(bytes) {
        const header = parsePacketHeader(bytes);
        if (!header) return;
        if (header.packetType !== 2 /* Fec */) this.recordSeq(header.seq);
        if (header.packetType === 2 /* Fec */) {
          this.handleParity(header, bytes);
        } else if (header.packetType === 0 /* Video */ || header.packetType === 1 /* Audio */) {
          this.handleFragment(header, bytes);
        } else if (header.packetType === 3 /* AudioBatch */) {
          this.handleFragment(header, bytes);
        }
      }
      recordSeq(seq) {
        let newGaps = false;
        if (!this.seqInit) {
          this.seqInit = true;
          this.highestSeq = seq;
          this.contiguous = seq;
        } else if (seq > this.highestSeq) {
          for (let s = this.highestSeq + 1; s < seq; s++) {
            if (!this.nackPending.has(s)) {
              this.nackPending.add(s);
              newGaps = true;
            }
          }
          this.highestSeq = seq;
        }
        if (!this.receivedSeq.has(seq)) {
          this.receivedSeq.add(seq);
          this.seqOrder.push(seq);
          while (this.seqOrder.length > this.seqWindow)
            this.receivedSeq.delete(this.seqOrder.shift());
          while (this.receivedSeq.has(this.contiguous + 1)) this.contiguous++;
        }
        if (newGaps) this.flushNack();
      }
      handleFragment(header, packet) {
        if (header.frameId === 0) return;
        if (this.mediaInit && header.frameId <= this.resolvedUpTo) return;
        if (this.mediaInit) {
          for (let f = this.nextMediaFrameId; f < header.frameId; f++) {
            if (!this.pending.has(f) && !this.completedMedia.has(f))
              this.pending.set(f, phantom());
          }
        }
        if (this.completedMedia.has(header.frameId)) return;
        let frame = this.pending.get(header.frameId);
        if (!frame) {
          frame = {
            packets: new Array(header.fragmentCount).fill(null),
            packetSeq: new Array(header.fragmentCount).fill(0),
            receivedCount: 0,
            fragmentCount: header.fragmentCount,
            createdAt: nowMs(),
            isAudio: header.packetType !== 0 /* Video */,
            isBatch: header.packetType === 3 /* AudioBatch */,
            parities: []
          };
          this.pending.set(header.frameId, frame);
        } else if (frame.fragmentCount === 0) {
          frame.fragmentCount = header.fragmentCount;
          frame.packets = new Array(header.fragmentCount).fill(null);
          frame.packetSeq = new Array(header.fragmentCount).fill(0);
          frame.isAudio = header.packetType !== 0 /* Video */;
          frame.isBatch = header.packetType === 3 /* AudioBatch */;
        }
        if (header.fragmentId >= frame.fragmentCount) return;
        if (frame.packets[header.fragmentId] === null) {
          frame.packets[header.fragmentId] = packet;
          frame.packetSeq[header.fragmentId] = header.seq;
          frame.receivedCount++;
        }
        if (frame.receivedCount === frame.fragmentCount) {
          this.pending.delete(header.frameId);
          const body = assembleChunk(frame);
          const chunks = frame.isBatch ? splitBatch(body) : [body];
          this.completedMedia.set(header.frameId, { chunks, isAudio: frame.isAudio });
          this.deliverInOrderMedia();
        }
      }
      handleParity(header, packet) {
        const frame = this.pending.get(header.frameId);
        if (!frame) return;
        const body = Math.min(header.payloadSize, packet.length - QOVP_HEADER_SIZE);
        frame.parities.push({
          payload: packet.slice(QOVP_HEADER_SIZE, QOVP_HEADER_SIZE + body),
          firstSeq: header.seq,
          groupSize: header.fragmentCount
        });
      }
      // Spec section 5.2: missing exactly one group member -> reconstruct the
      // full datagram from the parity packet.
      tryRepair(frame) {
        if (frame.fragmentCount === 0) return;
        for (const { payload, firstSeq, groupSize } of frame.parities) {
          if (payload.length === 0 || groupSize < 2) continue;
          const recon = payload.slice();
          let groupMembers = 0;
          for (let i = 0; i < frame.fragmentCount; i++) {
            const p = frame.packets[i];
            if (!p) continue;
            const s = frame.packetSeq[i];
            if (s >= firstSeq && s < firstSeq + groupSize) {
              groupMembers++;
              for (let b = 0; b < p.length; b++) recon[b] ^= p[b];
            }
          }
          if (groupMembers !== groupSize - 1) continue;
          const repaired = parsePacketHeader(recon);
          if (!repaired || repaired.fragmentId >= frame.fragmentCount) continue;
          if (frame.packets[repaired.fragmentId] !== null) continue;
          frame.packets[repaired.fragmentId] = recon;
          frame.packetSeq[repaired.fragmentId] = repaired.seq;
          frame.receivedCount++;
          this.fecRecoveries++;
          break;
        }
      }
      sweepDeadlines() {
        const now = nowMs();
        const dropped = [];
        for (const [frameId, frame] of [...this.pending]) {
          if (now - frame.createdAt < this.deadline()) continue;
          if (frame.fragmentCount === 0) {
            this.pending.delete(frameId);
            this.framesDropped++;
            dropped.push(frameId);
            this.advanceWatermarkOnDrop(frameId);
            continue;
          }
          this.tryRepair(frame);
          this.pending.delete(frameId);
          if (frame.receivedCount === frame.fragmentCount) {
            const body = assembleChunk(frame);
            const chunks = frame.isBatch ? splitBatch(body) : [body];
            this.completedMedia.set(frameId, { chunks, isAudio: frame.isAudio });
          } else {
            this.framesDropped++;
            dropped.push(frameId);
            this.advanceWatermarkOnDrop(frameId);
          }
        }
        for (const id of dropped) this.onFrameDropped(id);
        this.deliverInOrderMedia();
      }
      advanceWatermarkOnDrop(frameId) {
        if (!this.mediaInit) {
          this.mediaInit = true;
          this.nextMediaFrameId = frameId + 1;
        } else if (frameId >= this.nextMediaFrameId) {
          this.nextMediaFrameId = frameId + 1;
        }
        this.resolvedUpTo = Math.max(this.resolvedUpTo, frameId);
      }
      // Spec sections 3/6: media chunks (video and audio) are delivered in
      // frame_id order; a dropped frame advances the watermark so late
      // retransmits are discarded.
      deliverInOrderMedia() {
        if (!this.mediaInit && this.completedMedia.size > 0) {
          this.mediaInit = true;
          this.nextMediaFrameId = Math.min(...this.completedMedia.keys());
        }
        while (this.completedMedia.has(this.nextMediaFrameId)) {
          const entry = this.completedMedia.get(this.nextMediaFrameId);
          this.completedMedia.delete(this.nextMediaFrameId);
          this.framesDelivered++;
          for (const chunk of entry.chunks) this.onChunk(chunk, entry.isAudio);
          this.resolvedUpTo = this.nextMediaFrameId;
          this.nextMediaFrameId++;
        }
      }
      flushNack() {
        if (this.nackPending.size === 0) return;
        const missing = [...this.nackPending].sort((a, b) => a - b);
        this.nackPending.clear();
        let line = "NACK";
        let i = 0;
        while (i < missing.length) {
          const from = missing[i];
          let to = from;
          while (i + 1 < missing.length && missing[i + 1] === to + 1) to = missing[++i];
          line += ` seq=${from}` + (to !== from ? `-${to}` : "");
          i++;
        }
        this.nackSent++;
        this.sendControl(line);
      }
      controlTick() {
        const now = nowMs();
        this.flushNack();
        if (now - this.lastPingAt >= 500) {
          this.lastPingAt = now;
          this.sendControl(`PING t=${Math.round(performance.now() * 1e3)}`);
        }
        if (now - this.lastReportAt >= this.reportIntervalMs) {
          this.lastReportAt = now;
          this.sendReport();
        }
      }
      // Spec section 6 receiver report: loss %, RTT, buffer depth, highest
      // contiguous seq — every 500 ms. Loss is measured up to the contiguity
      // watermark so in-flight packets are never counted as lost.
      sendReport() {
        const top = this.contiguous;
        const expected = this.seqInit ? top - this.contiguousMark : 0;
        let missing = 0;
        for (let s = this.contiguousMark + 1; s <= top; s++)
          if (!this.receivedSeq.has(s)) missing++;
        const loss = expected > 0 ? missing * 100 / expected : 0;
        this.contiguousMark = top;
        this.lastReportLoss = loss;
        const rttUs = this.lastRttMs > 0 ? Math.round(this.lastRttMs * 1e3) : 0;
        const bufMs = Math.round(this.pending.size * this.frameIntervalMs);
        this.sendControl(`REPORT loss=${Math.round(loss)} rtt=${rttUs} buf=${bufMs} since=${top}`);
      }
      handlePong(line) {
        const m = /t=(\d+)/.exec(line);
        if (m) this.lastRttMs = (performance.now() * 1e3 - parseInt(m[1], 10)) / 1e3;
      }
    };
  }
});

// ../../packages/qov/src/qov-streaming-decoder.ts
var FileDataSource, UrlDataSource, QovStreamingDecoder;
var init_qov_streaming_decoder = __esm({
  "../../packages/qov/src/qov-streaming-decoder.ts"() {
    "use strict";
    init_qov_types();
    init_lz4();
    init_range_coder();
    init_qov_types();
    init_color_utils();
    init_qoa();
    init_qov_types();
    init_dct();
    init_dct_decode();
    init_motion();
    FileDataSource = class {
      data;
      constructor(data) {
        this.data = data;
      }
      getSize() {
        return this.data.length;
      }
      async read(offset, length) {
        return this.data.subarray(offset, offset + length);
      }
      isAvailable(offset, length) {
        return offset + length <= this.data.length;
      }
      isComplete() {
        return true;
      }
      getLoadedSize() {
        return this.data.length;
      }
    };
    UrlDataSource = class {
      url;
      buffer = null;
      loadedSize = 0;
      totalSize = null;
      loading = false;
      loadPromise = null;
      constructor(url) {
        this.url = url;
      }
      async init() {
        try {
          const response = await fetch(this.url, { method: "HEAD" });
          const contentLength = response.headers.get("content-length");
          if (contentLength) {
            this.totalSize = parseInt(contentLength, 10);
            this.buffer = new Uint8Array(this.totalSize);
          }
        } catch (e) {
          console.warn("[UrlDataSource] HEAD request failed, will determine size during download");
        }
        this.startDownload();
      }
      async startDownload() {
        if (this.loading) return;
        this.loading = true;
        this.loadPromise = (async () => {
          try {
            const response = await fetch(this.url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const reader = response.body?.getReader();
            if (!reader) throw new Error("No response body");
            if (this.totalSize === null) {
              const contentLength = response.headers.get("content-length");
              if (contentLength) {
                this.totalSize = parseInt(contentLength, 10);
                this.buffer = new Uint8Array(this.totalSize);
              }
            }
            const chunks = [];
            let totalRead = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (this.buffer && this.totalSize) {
                this.buffer.set(value, totalRead);
              } else {
                chunks.push(value);
              }
              totalRead += value.length;
              this.loadedSize = totalRead;
            }
            if (!this.buffer) {
              this.totalSize = totalRead;
              this.buffer = new Uint8Array(totalRead);
              let offset = 0;
              for (const chunk of chunks) {
                this.buffer.set(chunk, offset);
                offset += chunk.length;
              }
            }
            this.loadedSize = this.totalSize;
          } catch (e) {
            console.error("[UrlDataSource] Download error:", e);
            throw e;
          } finally {
            this.loading = false;
          }
        })();
      }
      getSize() {
        return this.totalSize;
      }
      async read(offset, length) {
        while (this.loadedSize < offset + length && this.loading) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (!this.buffer || offset + length > this.buffer.length) {
          throw new Error(`Cannot read ${length} bytes at offset ${offset}`);
        }
        return this.buffer.subarray(offset, offset + length);
      }
      isAvailable(offset, length) {
        return this.loadedSize >= offset + length;
      }
      // No more bytes will arrive once the download has finished (or failed);
      // lets buildIndex stop at EOF even when the total size is unknown
      isComplete() {
        return this.loadPromise !== null && !this.loading;
      }
      getLoadedSize() {
        return this.loadedSize;
      }
      // Wait for download to complete
      async waitForComplete() {
        if (this.loadPromise) {
          await this.loadPromise;
        }
      }
    };
    QovStreamingDecoder = class {
      source;
      header = null;
      chunks = [];
      keyframeIndices = [];
      // Frame indices that are keyframes
      totalFrames = 0;
      headerSize = 24;
      headerParsed = false;
      indexBuilt = false;
      // Frames known to the index (live sources: grows via extendIndex())
      get frameCount() {
        return this.totalFrames;
      }
      // Stream dimensions from the parsed header (0 until parseHeader resolves)
      get width() {
        return this.header?.width ?? 0;
      }
      get height() {
        return this.header?.height ?? 0;
      }
      // Decoder state
      index = new Array(64);
      prevPixel = { r: 0, g: 0, b: 0, a: 255 };
      prevFrame = null;
      currFrame = null;
      lastDecodedFrameIndex = -1;
      decoding = false;
      // Lock to prevent concurrent decoding
      // YUV state
      isYuvMode = false;
      hasYuvAlpha = false;
      prevYPlane = null;
      prevUPlane = null;
      prevVPlane = null;
      prevAPlane = null;
      currYPlane = null;
      currUPlane = null;
      currVPlane = null;
      currAPlane = null;
      // For decompression
      activeData = null;
      activePos = 0;
      // Callbacks
      onProgress;
      onHeaderReady;
      onFrameReady;
      constructor(source) {
        this.source = source;
        this.resetIndex();
      }
      resetIndex() {
        for (let i = 0; i < 64; i++) {
          this.index[i] = { r: 0, g: 0, b: 0, a: 0 };
        }
        this.prevPixel = { r: 0, g: 0, b: 0, a: 255 };
      }
      // Parse file header
      async parseHeader() {
        if (this.header) return this.header;
        const headerData = await this.source.read(0, 24);
        const magic = String.fromCharCode(headerData[0], headerData[1], headerData[2], headerData[3]);
        if (magic !== "qovf") {
          throw new Error(`Invalid QOV magic: ${magic}`);
        }
        const version = headerData[4];
        if (version === 1) {
          throw new Error("Unsupported QOV version: 0x01 (deprecated in v3.10; re-encode with a current encoder)");
        }
        if (version !== 2 && version !== 3) {
          throw new Error(`Unsupported QOV version: ${version}`);
        }
        this.headerSize = version === QOV_VERSION_LOSSY ? 32 : 24;
        this.header = {
          magic,
          version,
          flags: headerData[5],
          width: headerData[6] << 8 | headerData[7],
          height: headerData[8] << 8 | headerData[9],
          frameRateNum: headerData[10] << 8 | headerData[11],
          frameRateDen: headerData[12] << 8 | headerData[13],
          totalFrames: (headerData[14] << 24 | headerData[15] << 16 | headerData[16] << 8 | headerData[17]) >>> 0,
          audioChannels: headerData[18],
          audioRate: headerData[19] << 16 | headerData[20] << 8 | headerData[21],
          colorspace: headerData[22]
        };
        if (this.header.width === 0 || this.header.height === 0 || this.header.width > QOV_MAX_DIMENSION || this.header.height > QOV_MAX_DIMENSION || this.header.width * this.header.height > QOV_MAX_PIXELS) {
          throw new Error(`Invalid frame dimensions: ${this.header.width}x${this.header.height}`);
        }
        if (this.header.frameRateDen === 0) {
          throw new Error("Invalid frame rate: denominator is 0");
        }
        if (version === QOV_VERSION_LOSSY) {
          this.header.quality = headerData[23];
          const extData = await this.source.read(24, 8);
          this.header.yQuantBase = extData[0];
          this.header.uvQuantBase = extData[1];
          this.header.temporalThresh = extData[2];
          this.header.dctQpBase = extData[3];
        }
        const cs = this.header.colorspace;
        this.isYuvMode = cs >= QOV_COLORSPACE_YUV420 && cs <= QOV_COLORSPACE_YUVA420;
        this.hasYuvAlpha = (this.header.flags & QOV_FLAG_HAS_ALPHA) !== 0 || cs === QOV_COLORSPACE_YUVA420;
        const pixelCount = this.header.width * this.header.height * 4;
        this.prevFrame = new Uint8ClampedArray(pixelCount);
        this.currFrame = new Uint8ClampedArray(pixelCount);
        for (let i = 3; i < pixelCount; i += 4) {
          this.prevFrame[i] = 255;
          this.currFrame[i] = 255;
        }
        if (this.isYuvMode) {
          this.initYuvPlanes();
        }
        this.headerParsed = true;
        this.onHeaderReady?.(this.header);
        return this.header;
      }
      initYuvPlanes() {
        if (!this.header) return;
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        let uvSize;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          uvSize = Math.ceil(width / 2) * Math.ceil(height / 2);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          uvSize = Math.ceil(width / 2) * height;
        } else {
          uvSize = ySize;
        }
        this.prevYPlane = new Uint8Array(ySize);
        this.prevUPlane = new Uint8Array(uvSize);
        this.prevVPlane = new Uint8Array(uvSize);
        this.currYPlane = new Uint8Array(ySize);
        this.currUPlane = new Uint8Array(uvSize);
        this.currVPlane = new Uint8Array(uvSize);
        if (this.hasYuvAlpha) {
          this.prevAPlane = new Uint8Array(ySize);
          this.currAPlane = new Uint8Array(ySize);
        }
      }
      // Build chunk index by scanning file
      // Live sources: (re)walk the index without waiting for more data. Safe to
      // call as chunks arrive — the chunk list is rebuilt from scratch and
      // offsets are stable for append-only data. Marks the index built so
      // decodeFrame does not trigger the blocking buildIndex().
      async extendIndex() {
        if (!this.header) await this.parseHeader();
        this.indexBuilt = false;
        await this.buildIndex(false);
      }
      async buildIndex(wait = true) {
        if (this.indexBuilt) return;
        if (!this.header) await this.parseHeader();
        this.chunks = [];
        this.keyframeIndices = [];
        this.totalFrames = 0;
        let offset = this.headerSize;
        const fileSize = this.source.getSize();
        while (fileSize === null || offset < fileSize) {
          const headerSize = 10;
          if (!this.source.isAvailable(offset, headerSize)) {
            if (!wait || this.source.isComplete?.() === true) {
              this.indexBuilt = true;
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
            continue;
          }
          const headerData = await this.source.read(offset, headerSize);
          const chunkType = headerData[0];
          const chunkFlags = headerData[1];
          let chunkSize;
          let timestamp;
          chunkSize = (headerData[2] << 24 | headerData[3] << 16 | headerData[4] << 8 | headerData[5]) >>> 0;
          timestamp = (headerData[6] << 24 | headerData[7] << 16 | headerData[8] << 8 | headerData[9]) >>> 0;
          if (!this.source.isAvailable(offset, headerSize + chunkSize)) {
            if (!wait || this.source.isComplete?.() === true) {
              this.indexBuilt = true;
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
            continue;
          }
          if (chunkFlags & QOV_CHUNK_FLAG_COMPRESSED) {
          }
          let frameIndex = -1;
          if (chunkType === QOV_CHUNK_KEYFRAME) {
            frameIndex = this.totalFrames;
            this.keyframeIndices.push(this.totalFrames);
            this.totalFrames++;
          } else if (chunkType === QOV_CHUNK_PFRAME || chunkType === QOV_CHUNK_BFRAME) {
            frameIndex = this.totalFrames;
            this.totalFrames++;
          }
          this.chunks.push({
            offset,
            type: chunkType,
            flags: chunkFlags,
            size: chunkSize + headerSize,
            timestamp,
            frameIndex
          });
          if (chunkType === QOV_CHUNK_END) {
            break;
          }
          if (chunkSize <= 0 || chunkSize > 1 << 30) {
            console.error(`[StreamingDecoder] Invalid chunk size ${chunkSize} at offset ${offset}; stopping index build`);
            break;
          }
          if (fileSize !== null && offset + headerSize + chunkSize > fileSize) {
            console.error(`[StreamingDecoder] Chunk at offset ${offset} exceeds file size ${fileSize}; stopping index build (truncated file?)`);
            break;
          }
          offset += headerSize + chunkSize;
          this.onFrameReady?.(this.totalFrames, this.header?.totalFrames || this.totalFrames);
          this.onProgress?.(this.source.getLoadedSize(), this.source.getSize());
        }
        this.indexBuilt = true;
      }
      // Get frame count (may increase during streaming)
      getFrameCount() {
        return this.totalFrames;
      }
      // Get keyframe indices
      getKeyframeIndices() {
        return [...this.keyframeIndices];
      }
      // Find the keyframe at or before the given frame index
      findPrecedingKeyframe(frameIndex) {
        let keyframeIdx = 0;
        for (const kf of this.keyframeIndices) {
          if (kf <= frameIndex) {
            keyframeIdx = kf;
          } else {
            break;
          }
        }
        return keyframeIdx;
      }
      // Decode a specific frame
      async decodeFrame(frameIndex) {
        while (this.decoding) {
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
        this.decoding = true;
        try {
          if (!this.header) await this.parseHeader();
          if (!this.indexBuilt) await this.buildIndex();
          if (frameIndex < 0 || frameIndex >= this.totalFrames) {
            return null;
          }
          if (frameIndex <= this.lastDecodedFrameIndex - 1 || frameIndex > this.lastDecodedFrameIndex + 1) {
            const keyframeIdx = this.findPrecedingKeyframe(frameIndex);
            this.resetIndex();
            this.lastDecodedFrameIndex = keyframeIdx - 1;
            for (let i = keyframeIdx; i <= frameIndex; i++) {
              await this.decodeNextFrame(i);
            }
          } else if (frameIndex === this.lastDecodedFrameIndex + 1) {
            await this.decodeNextFrame(frameIndex);
          }
          return {
            pixels: new Uint8ClampedArray(this.prevFrame),
            timestamp: this.getFrameTimestamp(frameIndex),
            isKeyframe: this.keyframeIndices.includes(frameIndex),
            frameNumber: frameIndex
          };
        } finally {
          this.decoding = false;
        }
      }
      // Fetch and decode all audio chunks
      async getAudioTracks() {
        if (!this.header) await this.parseHeader();
        if (!this.indexBuilt) await this.buildIndex();
        if (this.header.audioChannels === 0) return null;
        const audioChunks = this.chunks.filter((c) => c.type === QOV_CHUNK_AUDIO && c.flags === 0);
        if (audioChunks.length === 0) return null;
        const qoa = new QoaDecoder();
        const samples = [];
        for (const chunk of audioChunks) {
          const headerSize = 10;
          const dataSize = chunk.size - headerSize;
          const chunkData = await this.source.read(chunk.offset + headerSize, dataSize);
          const frame = qoa.decodeFrame(chunkData);
          if (frame) {
            samples.push(frame.samples);
          }
        }
        return {
          samples,
          channels: this.header.audioChannels,
          rate: this.header.audioRate
        };
      }
      getFrameTimestamp(frameIndex) {
        for (const chunk of this.chunks) {
          if (chunk.frameIndex === frameIndex) {
            return chunk.timestamp;
          }
        }
        return 0;
      }
      // Capture timestamp (µs) of an indexed frame, for live display pacing;
      // 0 when the index does not cover the frame (yet).
      frameTimestamp(frameIndex) {
        return this.getFrameTimestamp(frameIndex);
      }
      async decodeNextFrame(frameIndex) {
        const chunk = this.chunks.find((c) => c.frameIndex === frameIndex);
        if (!chunk) {
          throw new Error(`No chunk found for frame ${frameIndex}`);
        }
        const headerSize = 10;
        const dataSize = chunk.size - headerSize;
        let chunkData = await this.source.read(chunk.offset + headerSize, dataSize);
        const hasMotion = (chunk.flags & QOV_CHUNK_FLAG_MOTION) !== 0;
        const isCompressed = (chunk.flags & QOV_CHUNK_FLAG_COMPRESSED) !== 0;
        const isRange = (chunk.flags & QOV_CHUNK_FLAG_RANGE) !== 0;
        const isYuvChunk = (chunk.flags & 1) !== 0;
        if (isRange) {
          const uncompressedSize = (chunkData[0] << 24 | chunkData[1] << 16 | chunkData[2] << 8 | chunkData[3]) >>> 0;
          chunkData = rangeDecode(chunkData.subarray(4), uncompressedSize);
        } else if (isCompressed) {
          const uncompressedSize = (chunkData[0] << 24 | chunkData[1] << 16 | chunkData[2] << 8 | chunkData[3]) >>> 0;
          const compressedData = chunkData.subarray(4);
          chunkData = lz4Decompress(compressedData, uncompressedSize);
        }
        if (chunk.type === QOV_CHUNK_KEYFRAME) {
          if (isYuvChunk || this.isYuvMode) {
            const isDctKeyframe = (chunk.flags & QOV_CHUNK_FLAG_DCT_BLOCKS) !== 0;
            this.decodeYuvKeyframeFromData(chunkData, isDctKeyframe, (chunk.flags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0);
          } else {
            this.decodeRgbKeyframeFromData(chunkData);
          }
        } else if (chunk.type === QOV_CHUNK_PFRAME) {
          if (isYuvChunk || this.isYuvMode) {
            const isDct = (chunk.flags & QOV_CHUNK_FLAG_DCT_BLOCKS) !== 0;
            const hasBand = isDct && (chunk.flags & QOV_CHUNK_FLAG_REFRESH_BAND) !== 0;
            const eg = isDct && (chunk.flags & QOV_CHUNK_FLAG_EXP_GOLOB) !== 0;
            const structured = isDct && (chunk.flags & QOV_CHUNK_FLAG_STRUCTURED) !== 0;
            this.decodeYuvPFrameFromData(chunkData, hasMotion, isDct, hasBand, eg, structured);
          } else {
            this.decodeRgbPFrameFromData(chunkData, hasMotion);
          }
        }
        this.lastDecodedFrameIndex = frameIndex;
      }
      // Simplified read from activeData
      readU8() {
        if (this.activePos >= this.activeData.length) {
          throw new Error(`readU8: activePos ${this.activePos} >= data length ${this.activeData.length}`);
        }
        return this.activeData[this.activePos++];
      }
      readU16() {
        return this.readU8() << 8 | this.readU8();
      }
      colorHash(c) {
        return (c.r * 3 + c.g * 5 + c.b * 7 + c.a * 11) % 64;
      }
      // RGB keyframe decoding
      decodeRgbKeyframeFromData(data) {
        this.activeData = data;
        this.activePos = 0;
        const pixelCount = this.header.width * this.header.height;
        const dataEnd = data.length - 8;
        let px = 0;
        this.resetIndex();
        while (px < pixelCount && this.activePos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 254) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
          } else if (b1 === 255) {
            this.prevPixel.r = this.readU8();
            this.prevPixel.g = this.readU8();
            this.prevPixel.b = this.readU8();
            this.prevPixel.a = this.readU8();
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            this.prevPixel = { ...this.index[idx] };
          } else if ((b1 & 192) === 64) {
            this.prevPixel.r = this.prevPixel.r + (b1 >> 4 & 3) - 2 & 255;
            this.prevPixel.g = this.prevPixel.g + (b1 >> 2 & 3) - 2 & 255;
            this.prevPixel.b = this.prevPixel.b + (b1 & 3) - 2 & 255;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.prevPixel.r = this.prevPixel.r + dg + dr_dg & 255;
            this.prevPixel.g = this.prevPixel.g + dg & 255;
            this.prevPixel.b = this.prevPixel.b + dg + db_dg & 255;
          } else if ((b1 & 192) === 192) {
            const run = (b1 & 63) + 1;
            for (let i = 0; i < run && px < pixelCount; i++) {
              const offset2 = px * 4;
              this.currFrame[offset2] = this.prevPixel.r;
              this.currFrame[offset2 + 1] = this.prevPixel.g;
              this.currFrame[offset2 + 2] = this.prevPixel.b;
              this.currFrame[offset2 + 3] = this.prevPixel.a;
              px++;
            }
            continue;
          }
          this.index[this.colorHash(this.prevPixel)] = { ...this.prevPixel };
          const offset = px * 4;
          this.currFrame[offset] = this.prevPixel.r;
          this.currFrame[offset + 1] = this.prevPixel.g;
          this.currFrame[offset + 2] = this.prevPixel.b;
          this.currFrame[offset + 3] = this.prevPixel.a;
          px++;
        }
        [this.prevFrame, this.currFrame] = [this.currFrame, this.prevFrame];
        this.activeData = null;
      }
      // RGB P-frame decoding
      decodeRgbPFrameFromData(data, hasMotion) {
        this.activeData = data;
        this.activePos = 0;
        const pixelCount = this.header.width * this.header.height;
        const dataEnd = data.length - 8;
        if (hasMotion) {
          const mv = parseMvBlock(this.readU8.bind(this), this.header.width, this.header.height);
          compensateFrame(this.prevFrame, this.header.width, this.header.height, mv, this.currFrame);
        } else {
          this.currFrame.set(this.prevFrame);
        }
        let px = 0;
        while (px < pixelCount && this.activePos < dataEnd) {
          const b1 = this.readU8();
          if (b1 === 0) {
            const skip = this.readU16();
            px += skip;
          } else if ((b1 & 192) === 192 && b1 < 254) {
            const skip = (b1 & 63) + 1;
            px += skip;
          } else if (b1 === QOV_OP_SKIP_SIMILAR || b1 === QOV_OP_SKIP_SIMILAR_LONG) {
            const count = b1 === QOV_OP_SKIP_SIMILAR ? this.readU8() : this.readU16();
            this.readU8();
            for (let i = 0; i < count && px < pixelCount; i++) {
              const offset = px * 4;
              this.currFrame[offset] = this.prevFrame[offset];
              this.currFrame[offset + 1] = this.prevFrame[offset + 1];
              this.currFrame[offset + 2] = this.prevFrame[offset + 2];
              this.currFrame[offset + 3] = this.prevFrame[offset + 3];
              px++;
            }
          } else if ((b1 & 192) === 64) {
            const offset = px * 4;
            this.currFrame[offset] = this.currFrame[offset] + (b1 >> 4 & 3) - 2 & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + (b1 >> 2 & 3) - 2 & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + (b1 & 3) - 2 & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 128) {
            const b2 = this.readU8();
            const offset = px * 4;
            const dg = (b1 & 63) - 32;
            const dr_dg = (b2 >> 4 & 15) - 8;
            const db_dg = (b2 & 15) - 8;
            this.currFrame[offset] = this.currFrame[offset] + dg + dr_dg & 255;
            this.currFrame[offset + 1] = this.currFrame[offset + 1] + dg & 255;
            this.currFrame[offset + 2] = this.currFrame[offset + 2] + dg + db_dg & 255;
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            const c = this.index[idx];
            const offset = px * 4;
            this.currFrame[offset] = c.r;
            this.currFrame[offset + 1] = c.g;
            this.currFrame[offset + 2] = c.b;
            this.currFrame[offset + 3] = c.a;
            px++;
          } else if (b1 === 254) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          } else if (b1 === 255) {
            const offset = px * 4;
            this.currFrame[offset] = this.readU8();
            this.currFrame[offset + 1] = this.readU8();
            this.currFrame[offset + 2] = this.readU8();
            this.currFrame[offset + 3] = this.readU8();
            const c = {
              r: this.currFrame[offset],
              g: this.currFrame[offset + 1],
              b: this.currFrame[offset + 2],
              a: this.currFrame[offset + 3]
            };
            this.index[this.colorHash(c)] = c;
            px++;
          }
        }
        [this.prevFrame, this.currFrame] = [this.currFrame, this.prevFrame];
        this.activeData = null;
      }
      // YUV keyframe decoding
      decodeYuvKeyframeFromData(data, isDct, eg = false) {
        this.activeData = data;
        this.activePos = 0;
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        let uvSize;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          uvSize = Math.ceil(width / 2) * Math.ceil(height / 2);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          uvSize = Math.ceil(width / 2) * height;
        } else {
          uvSize = ySize;
        }
        if (isDct) {
          const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
          const qpBase = this.header.dctQpBase || 20;
          const readU8 = this.readU8.bind(this);
          const blockBuf = new Float32Array(64);
          decodeIntraPlaneDctInto(readU8, this.currYPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, eg);
          decodeIntraPlaneDctInto(readU8, this.currUPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, eg);
          decodeIntraPlaneDctInto(readU8, this.currVPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, eg);
          if (this.hasYuvAlpha && this.currAPlane) {
            decodeIntraPlaneDctInto(readU8, this.currAPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, eg);
          }
        } else {
          this.decodeYuvPlane(this.currYPlane, ySize, false);
          this.decodeYuvPlane(this.currUPlane, uvSize, false);
          this.decodeYuvPlane(this.currVPlane, uvSize, false);
          if (this.hasYuvAlpha && this.currAPlane) {
            this.decodeYuvPlane(this.currAPlane, ySize, false);
          }
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        [this.prevFrame, this.currFrame] = [this.currFrame, this.prevFrame];
        this.activeData = null;
      }
      // YUV P-frame decoding
      decodeYuvPFrameFromData(data, hasMotion, isDct, hasBand = false, eg = false, structured = false) {
        this.activeData = data;
        this.activePos = 0;
        const { width, height, colorspace } = this.header;
        const ySize = width * height;
        const { w: uvW, h: uvH } = chromaPlaneDims(colorspace, width, height);
        const uvSize = uvW * uvH;
        const band = hasBand ? this.readU8() : -1;
        const rowsY = Math.ceil(height / 8);
        const rowsC = Math.ceil(uvH / 8);
        const yr0 = band < 0 ? -1 : Math.floor(rowsY * band / QOV_INTRA_REFRESH_BANDS);
        const yr1 = band < 0 ? -1 : Math.floor(rowsY * (band + 1) / QOV_INTRA_REFRESH_BANDS);
        const cr0 = band < 0 ? -1 : Math.floor(rowsC * band / QOV_INTRA_REFRESH_BANDS);
        const cr1 = band < 0 ? -1 : Math.floor(rowsC * (band + 1) / QOV_INTRA_REFRESH_BANDS);
        const mv = hasMotion ? parseMvBlock(this.readU8.bind(this), width, height) : null;
        if (mv) {
          const cm = chromaMotionParams(colorspace);
          compensatePlane(this.prevYPlane, width, height, mv, this.currYPlane, 1, 1, 0, 0);
          compensatePlane(this.prevUPlane, uvW, uvH, mv, this.currUPlane, cm.sx, cm.sy, cm.shx, cm.shy);
          compensatePlane(this.prevVPlane, uvW, uvH, mv, this.currVPlane, cm.sx, cm.sy, cm.shx, cm.shy);
          if (this.hasYuvAlpha && this.currAPlane && this.prevAPlane) {
            compensatePlane(this.prevAPlane, width, height, mv, this.currAPlane, 1, 1, 0, 0);
          }
        } else {
          this.currYPlane.set(this.prevYPlane);
          this.currUPlane.set(this.prevUPlane);
          this.currVPlane.set(this.prevVPlane);
          if (this.hasYuvAlpha && this.currAPlane && this.prevAPlane) {
            this.currAPlane.set(this.prevAPlane);
          }
        }
        if (isDct) {
          const qpBase = this.header.dctQpBase || 20;
          const blockBuf = new Float32Array(64);
          const readU8 = this.readU8.bind(this);
          decodePlaneDctInto(readU8, this.currYPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, yr0, yr1, eg, structured);
          decodePlaneDctInto(readU8, this.currUPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, cr0, cr1, eg, structured);
          decodePlaneDctInto(readU8, this.currVPlane, uvW, uvH, DEFAULT_QUANT_CHROMA, QOV_OP_DCT_UV, qpBase, blockBuf, cr0, cr1, eg, structured);
          if (this.hasYuvAlpha && this.currAPlane) {
            decodePlaneDctInto(readU8, this.currAPlane, width, height, DEFAULT_QUANT_LUMA, QOV_OP_DCT_Y, qpBase, blockBuf, yr0, yr1, eg, structured);
          }
        } else {
          this.decodeYuvPlane(this.currYPlane, ySize, true);
          this.decodeYuvPlane(this.currUPlane, uvSize, true);
          this.decodeYuvPlane(this.currVPlane, uvSize, true);
          if (this.hasYuvAlpha && this.currAPlane && this.prevAPlane) {
            this.decodeYuvPlane(this.currAPlane, ySize, true);
          }
        }
        this.yuvPlanesToRgba();
        [this.prevYPlane, this.currYPlane] = [this.currYPlane, this.prevYPlane];
        [this.prevUPlane, this.currUPlane] = [this.currUPlane, this.prevUPlane];
        [this.prevVPlane, this.currVPlane] = [this.currVPlane, this.prevVPlane];
        if (this.hasYuvAlpha) {
          [this.prevAPlane, this.currAPlane] = [this.currAPlane, this.prevAPlane];
        }
        [this.prevFrame, this.currFrame] = [this.currFrame, this.prevFrame];
        this.activeData = null;
      }
      // Decode YUV plane
      decodeYuvPlane(plane, size, isPFrame) {
        let prevVal = 0;
        const yuvIndex = new Array(64).fill(-1);
        let px = 0;
        while (px < size && this.activePos < this.activeData.length - 8) {
          const b1 = this.readU8();
          if (b1 === 0 && isPFrame) {
            const skip = this.readU16();
            px += skip;
          } else if ((b1 & 192) === 192 && b1 < 254) {
            const count = (b1 & 63) + 1;
            if (isPFrame) {
              px += count;
            } else {
              for (let i = 0; i < count && px < size; i++) {
                plane[px++] = prevVal;
              }
            }
          } else if ((b1 & 192) === 0) {
            const idx = b1 & 63;
            prevVal = yuvIndex[idx];
            if (prevVal === -1) {
              console.error(`[StreamingDecoder] YUV: INDEX(${idx}) read from uninitialized slot! px=${px}, isPFrame=${isPFrame}`);
              console.error(`[StreamingDecoder] Index table state:`, yuvIndex.map((v, i) => v !== -1 ? `${i}:${v}` : null).filter(Boolean).join(", "));
              prevVal = 128;
            }
            plane[px++] = prevVal;
          } else if (isPFrame && (b1 === QOV_OP_SKIP_SIMILAR || b1 === QOV_OP_SKIP_SIMILAR_LONG)) {
            const count = b1 === QOV_OP_SKIP_SIMILAR ? this.readU8() : this.readU16();
            this.readU8();
            px += count;
          } else if ((b1 & 192) === 64) {
            const d = (b1 & 15) - 8;
            if (isPFrame) {
              plane[px] = plane[px] + d & 255;
              prevVal = plane[px];
            } else {
              prevVal = prevVal + d & 255;
              plane[px] = prevVal;
            }
            const idx = prevVal * 3 % 64;
            yuvIndex[idx] = prevVal;
            px++;
          } else if ((b1 & 192) === 128) {
            const d = (b1 & 63) - 32;
            if (isPFrame) {
              plane[px] = plane[px] + d & 255;
              prevVal = plane[px];
            } else {
              prevVal = prevVal + d & 255;
              plane[px] = prevVal;
            }
            const idx = prevVal * 3 % 64;
            yuvIndex[idx] = prevVal;
            px++;
          } else if (b1 === 254) {
            prevVal = this.readU8();
            const idx = prevVal * 3 % 64;
            yuvIndex[idx] = prevVal;
            plane[px++] = prevVal;
          }
        }
      }
      // Convert YUV planes to RGBA
      yuvPlanesToRgba() {
        if (!this.currYPlane || !this.currUPlane || !this.currVPlane) return;
        const { width, height, colorspace } = this.header;
        const aPlane = this.hasYuvAlpha ? this.currAPlane : null;
        let pixels;
        if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) {
          pixels = yuv420PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        } else if (colorspace === QOV_COLORSPACE_YUV422) {
          pixels = yuv422PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        } else {
          pixels = yuv444PlanesToRgba(this.currYPlane, this.currUPlane, this.currVPlane, aPlane, width, height);
        }
        this.currFrame.set(pixels);
      }
      // Get header (must call parseHeader first)
      getHeader() {
        return this.header;
      }
      // Check if header is ready
      isHeaderReady() {
        return this.headerParsed;
      }
      // Check if index is built
      isIndexReady() {
        return this.indexBuilt;
      }
      // Get file stats
      getFileStats() {
        if (!this.header || !this.indexBuilt) return null;
        const chunks = this.chunks.map((c) => ({
          type: c.type,
          typeName: getChunkTypeName(c.type),
          offset: c.offset,
          size: c.size,
          timestamp: c.timestamp,
          isKeyframe: c.type === QOV_CHUNK_KEYFRAME,
          isCompressed: (c.flags & QOV_CHUNK_FLAG_COMPRESSED) !== 0
        }));
        let duration = 0;
        for (const c of this.chunks) {
          if (c.timestamp > duration) duration = c.timestamp;
        }
        return {
          header: this.header,
          fileSize: this.source.getSize() || this.source.getLoadedSize(),
          chunks,
          keyframeIndices: [...this.keyframeIndices],
          indexTable: [],
          duration
        };
      }
    };
  }
});

// ../../packages/qov/src/qov-adaptation.ts
function inspectChunk(chunk, use32BitChunkSize = true) {
  const type = chunk[0];
  const flags = chunk[1];
  const headerSize = use32BitChunkSize ? 10 : 8;
  const bandOffset = headerSize + (chunkHasSizePrefix(flags) ? 4 : 0);
  const hasBand = (flags & QOV_CHUNK_FLAG_REFRESH_BAND) !== 0 && chunk.length > bandOffset;
  return {
    isKeyframe: type === QOV_CHUNK_KEYFRAME,
    hasRefreshBand: hasBand,
    bandIndex: hasBand ? chunk[bandOffset] : -1
  };
}
var QOV_REFRESH_BAND_CYCLE, QOV_DOWNSCALE_STAGES, PlaybackDecision, QovPlaybackGate, QovAdaptationController;
var init_qov_adaptation = __esm({
  "../../packages/qov/src/qov-adaptation.ts"() {
    "use strict";
    init_qov_types();
    QOV_REFRESH_BAND_CYCLE = 12;
    QOV_DOWNSCALE_STAGES = [
      { w: 256, h: 192 },
      { w: 160, h: 120 }
    ];
    PlaybackDecision = /* @__PURE__ */ ((PlaybackDecision2) => {
      PlaybackDecision2[PlaybackDecision2["Display"] = 0] = "Display";
      PlaybackDecision2[PlaybackDecision2["Heal"] = 1] = "Heal";
      return PlaybackDecision2;
    })(PlaybackDecision || {});
    QovPlaybackGate = class {
      keyframeRequestIntervalMs;
      healing = false;
      bandsPainted = 0;
      bandsInStream = false;
      lastKeyframeRequestAt = -1e9;
      // Fired at most once per interval (spec section 2.2 caps server handling
      // at 1/s; the receiver self-limits the same way).
      onKeyframeRequest = () => {
      };
      constructor(keyframeRequestIntervalMs = 1e3) {
        this.keyframeRequestIntervalMs = keyframeRequestIntervalMs;
      }
      get isHealing() {
        return this.healing;
      }
      onFrameArrived(isKeyframe, hasRefreshBand) {
        if (hasRefreshBand) this.bandsInStream = true;
        if (!this.healing) return 0 /* Display */;
        if (isKeyframe) {
          this.healing = false;
          this.bandsPainted = 0;
          return 0 /* Display */;
        }
        if (hasRefreshBand) {
          this.bandsPainted++;
          if (this.bandsPainted >= QOV_REFRESH_BAND_CYCLE) {
            this.healing = false;
            this.bandsPainted = 0;
            return 0 /* Display */;
          }
          return 1 /* Heal */;
        }
        this.requestKeyframeIfNeeded();
        return 1 /* Heal */;
      }
      onFrameLost() {
        this.healing = true;
        this.bandsPainted = 0;
        if (!this.bandsInStream) this.requestKeyframeIfNeeded();
      }
      requestKeyframeIfNeeded() {
        const now = Date.now();
        if (now - this.lastKeyframeRequestAt < this.keyframeRequestIntervalMs) return;
        this.lastKeyframeRequestAt = now;
        this.onKeyframeRequest();
      }
    };
    QovAdaptationController = class {
      startQuality;
      cooldownMs;
      quality;
      _fecGroupSize = 4;
      highLossStreak = 0;
      surplusStreak = 0;
      skipActive = false;
      skipToggle = false;
      rttEma = -1;
      lastQualityChangeAt = -1e9;
      rung = 0;
      rungAt = 0;
      deficitStreak = 0;
      onQualityChanged = () => {
      };
      onReferenceDropped = () => {
      };
      onDownscaleStageChanged = () => {
      };
      constructor(startQuality = 60, qualityChangeCooldownMs = 1e3) {
        this.startQuality = Math.min(Math.max(startQuality, 20), 99);
        this.quality = this.startQuality;
        this.cooldownMs = qualityChangeCooldownMs;
      }
      get currentQuality() {
        return Math.round(this.quality);
      }
      get fecGroupSize() {
        return this._fecGroupSize;
      }
      get frameSkipActive() {
        return this.skipActive;
      }
      get downscaleStage() {
        return this.rung;
      }
      get downscaleActive() {
        return this.rung > 0;
      }
      get rttEmaMs() {
        return this.rttEma;
      }
      // Frame-skip knob while the playout buffer drains: skip every other frame.
      shouldSkipFrame() {
        if (!this.skipActive) return false;
        this.skipToggle = !this.skipToggle;
        return this.skipToggle;
      }
      // One receiver report (spec section 2.2 REPORT, every 500 ms).
      // deliveredRatio = media bytes delivered / media bytes sent over the
      // report interval (1.0 = the channel carries everything we emit).
      onReport(lossPercent, rttMs, bufferMs, frameIntervalMs, deliveredRatio) {
        this._fecGroupSize = lossPercent < 0.5 ? 0 : lossPercent > 2 ? 3 : 4;
        if (frameIntervalMs > 0) {
          if (bufferMs < 2 * frameIntervalMs && deliveredRatio < 0.98) this.skipActive = true;
          else if (bufferMs > 4 * frameIntervalMs || deliveredRatio >= 0.98) this.skipActive = false;
        }
        if (lossPercent > 8) {
          if (++this.highLossStreak >= 3) {
            this.highLossStreak = 0;
            this.onReferenceDropped();
          }
        } else {
          this.highLossStreak = 0;
        }
        this.rttEma = this.rttEma < 0 ? rttMs : 0.8 * this.rttEma + 0.2 * rttMs;
        if (deliveredRatio < 0.9) {
          this.surplusStreak = 0;
          this.deficitStreak++;
          this.changeQuality(-10);
          if (this.currentQuality <= 20 && this.deficitStreak >= 2) {
            if (this.rung === 0) {
              this.rung = 1;
              this.rungAt = this.deficitStreak;
              this.onDownscaleStageChanged(1);
            } else if (this.rung === 1 && this.deficitStreak >= this.rungAt + 2) {
              this.rung = 2;
              this.onDownscaleStageChanged(2);
            }
          }
        } else if (lossPercent < 0.5 && deliveredRatio > 0.98) {
          this.deficitStreak = 0;
          if (++this.surplusStreak >= 3) {
            this.surplusStreak = 0;
            if (this.rung > 0) {
              this.rung--;
              this.onDownscaleStageChanged(this.rung);
            } else {
              this.changeQuality(10);
            }
          }
        } else {
          this.surplusStreak = 0;
          this.deficitStreak = 0;
        }
      }
      changeQuality(delta) {
        const now = Date.now();
        if (now - this.lastQualityChangeAt < this.cooldownMs) return;
        const next = Math.min(Math.max(this.quality + delta, 20), this.startQuality);
        if (next === this.quality) return;
        this.lastQualityChangeAt = now;
        this.quality = next;
        this.onQualityChanged(this.currentQuality);
      }
    };
  }
});

// ../../packages/qov/src/index.ts
var src_exports = {};
__export(src_exports, {
  BitReader: () => BitReader,
  BitWriter: () => BitWriter,
  DCT_SIZE: () => DCT_SIZE,
  DEFAULT_QUANT_CHROMA: () => DEFAULT_QUANT_CHROMA,
  DEFAULT_QUANT_LUMA: () => DEFAULT_QUANT_LUMA,
  FileDataSource: () => FileDataSource,
  PlaybackDecision: () => PlaybackDecision,
  QOA_FRAME_LEN: () => QOA_FRAME_LEN,
  QOA_HEADER_SIZE: () => QOA_HEADER_SIZE,
  QOA_MAGIC: () => QOA_MAGIC,
  QOA_MAX_CHANNELS: () => QOA_MAX_CHANNELS,
  QOA_MIN_FILE_SIZE: () => QOA_MIN_FILE_SIZE,
  QOA_SLICES_PER_FRAME: () => QOA_SLICES_PER_FRAME,
  QOA_SLICE_LEN: () => QOA_SLICE_LEN,
  QOVP_HEADER_SIZE: () => QOVP_HEADER_SIZE,
  QOVP_MAGIC: () => QOVP_MAGIC,
  QOVP_VERSION: () => QOVP_VERSION,
  QOV_AUDIO_RATE_SPEECH: () => QOV_AUDIO_RATE_SPEECH,
  QOV_CHUNK_AUDIO: () => QOV_CHUNK_AUDIO,
  QOV_CHUNK_AUDIO_FLAG_OPUS: () => QOV_CHUNK_AUDIO_FLAG_OPUS,
  QOV_CHUNK_BFRAME: () => QOV_CHUNK_BFRAME,
  QOV_CHUNK_END: () => QOV_CHUNK_END,
  QOV_CHUNK_FLAG_COMPRESSED: () => QOV_CHUNK_FLAG_COMPRESSED,
  QOV_CHUNK_FLAG_DCT_BLOCKS: () => QOV_CHUNK_FLAG_DCT_BLOCKS,
  QOV_CHUNK_FLAG_EXP_GOLOB: () => QOV_CHUNK_FLAG_EXP_GOLOB,
  QOV_CHUNK_FLAG_MOTION: () => QOV_CHUNK_FLAG_MOTION,
  QOV_CHUNK_FLAG_RANGE: () => QOV_CHUNK_FLAG_RANGE,
  QOV_CHUNK_FLAG_REFRESH_BAND: () => QOV_CHUNK_FLAG_REFRESH_BAND,
  QOV_CHUNK_FLAG_STRUCTURED: () => QOV_CHUNK_FLAG_STRUCTURED,
  QOV_CHUNK_FLAG_YUV: () => QOV_CHUNK_FLAG_YUV,
  QOV_CHUNK_INDEX: () => QOV_CHUNK_INDEX,
  QOV_CHUNK_KEYFRAME: () => QOV_CHUNK_KEYFRAME,
  QOV_CHUNK_PFRAME: () => QOV_CHUNK_PFRAME,
  QOV_CHUNK_SYNC: () => QOV_CHUNK_SYNC,
  QOV_COLORSPACE_LINEAR: () => QOV_COLORSPACE_LINEAR,
  QOV_COLORSPACE_LINEAR_A: () => QOV_COLORSPACE_LINEAR_A,
  QOV_COLORSPACE_SRGB: () => QOV_COLORSPACE_SRGB,
  QOV_COLORSPACE_SRGBA: () => QOV_COLORSPACE_SRGBA,
  QOV_COLORSPACE_YUV420: () => QOV_COLORSPACE_YUV420,
  QOV_COLORSPACE_YUV422: () => QOV_COLORSPACE_YUV422,
  QOV_COLORSPACE_YUV444: () => QOV_COLORSPACE_YUV444,
  QOV_COLORSPACE_YUVA420: () => QOV_COLORSPACE_YUVA420,
  QOV_COMPRESSION_LZ4: () => QOV_COMPRESSION_LZ4,
  QOV_COMPRESSION_NONE: () => QOV_COMPRESSION_NONE,
  QOV_DOWNSCALE_STAGES: () => QOV_DOWNSCALE_STAGES,
  QOV_FLAG_DCT_ENABLED: () => QOV_FLAG_DCT_ENABLED,
  QOV_FLAG_ENHANCED_COMP: () => QOV_FLAG_ENHANCED_COMP,
  QOV_FLAG_EXP_GOLOB: () => QOV_FLAG_EXP_GOLOB,
  QOV_FLAG_HAS_ALPHA: () => QOV_FLAG_HAS_ALPHA,
  QOV_FLAG_HAS_BFRAMES: () => QOV_FLAG_HAS_BFRAMES,
  QOV_FLAG_HAS_INDEX: () => QOV_FLAG_HAS_INDEX,
  QOV_FLAG_HAS_MOTION: () => QOV_FLAG_HAS_MOTION,
  QOV_FLAG_INTRA_DCT_KF: () => QOV_FLAG_INTRA_DCT_KF,
  QOV_FLAG_INTRA_REFRESH: () => QOV_FLAG_INTRA_REFRESH,
  QOV_FLAG_LOSSY_MODE: () => QOV_FLAG_LOSSY_MODE,
  QOV_INTRA_REFRESH_BANDS: () => QOV_INTRA_REFRESH_BANDS,
  QOV_MAX_DIMENSION: () => QOV_MAX_DIMENSION,
  QOV_MAX_PIXELS: () => QOV_MAX_PIXELS,
  QOV_OP_DCT_SKIP: () => QOV_OP_DCT_SKIP,
  QOV_OP_DCT_UV: () => QOV_OP_DCT_UV,
  QOV_OP_DCT_Y: () => QOV_OP_DCT_Y,
  QOV_OP_DCT_ZERO: () => QOV_OP_DCT_ZERO,
  QOV_OP_SKIP_SIMILAR: () => QOV_OP_SKIP_SIMILAR,
  QOV_OP_SKIP_SIMILAR_LONG: () => QOV_OP_SKIP_SIMILAR_LONG,
  QOV_REFRESH_BAND_CYCLE: () => QOV_REFRESH_BAND_CYCLE,
  QOV_S_MAX_FRAGMENT: () => QOV_S_MAX_FRAGMENT,
  QOV_S_MAX_PACKET: () => QOV_S_MAX_PACKET,
  QOV_VERSION_EXTENDED: () => QOV_VERSION_EXTENDED,
  QOV_VERSION_LOSSY: () => QOV_VERSION_LOSSY,
  QOV_VERSION_ORIGINAL: () => QOV_VERSION_ORIGINAL,
  QoaDecoder: () => QoaDecoder,
  QoaEncoder: () => QoaEncoder,
  QovAdaptationController: () => QovAdaptationController,
  QovDecoder: () => QovDecoder,
  QovEncoder: () => QovEncoder,
  QovPacketType: () => QovPacketType,
  QovPlaybackGate: () => QovPlaybackGate,
  QovStreamReceiver: () => QovStreamReceiver,
  QovStreamSender: () => QovStreamSender,
  QovStreamingDecoder: () => QovStreamingDecoder,
  UrlDataSource: () => UrlDataSource,
  ZIGZAG: () => ZIGZAG,
  chromaMotionParams: () => chromaMotionParams,
  chromaPlaneDims: () => chromaPlaneDims,
  chunkHasSizePrefix: () => chunkHasSizePrefix,
  compensateFrame: () => compensateFrame,
  compensatePlane: () => compensatePlane,
  decodeDctBlockInto: () => decodeDctBlockInto,
  decodeIntraPlaneDctInto: () => decodeIntraPlaneDctInto,
  decodePlaneDctInto: () => decodePlaneDctInto,
  deriveLossyParams: () => deriveLossyParams,
  estimateMotion: () => estimateMotion,
  forwardDCT: () => forwardDCT,
  getChunkTypeName: () => getChunkTypeName,
  getQualityName: () => getQualityName,
  inspectChunk: () => inspectChunk,
  intraPred: () => intraPred,
  inverseDCT: () => inverseDCT,
  inverseDCTRaw: () => inverseDCTRaw,
  lz4Compress: () => lz4Compress,
  lz4Decompress: () => lz4Decompress,
  parseMvBlock: () => parseMvBlock,
  parsePacketHeader: () => parsePacketHeader,
  rangeDecode: () => rangeDecode,
  rangeEncode: () => rangeEncode,
  rgbToYuv: () => rgbToYuv,
  rgbaToYuv420Planes: () => rgbaToYuv420Planes,
  rgbaToYuv422Planes: () => rgbaToYuv422Planes,
  rgbaToYuv444Planes: () => rgbaToYuv444Planes,
  writeMvBlock: () => writeMvBlock,
  writePacketHeader: () => writePacketHeader,
  yuv420PlanesToRgba: () => yuv420PlanesToRgba,
  yuv422PlanesToRgba: () => yuv422PlanesToRgba,
  yuv444PlanesToRgba: () => yuv444PlanesToRgba,
  yuvToRgb: () => yuvToRgb
});
var init_src = __esm({
  "../../packages/qov/src/index.ts"() {
    "use strict";
    init_qov_types();
    init_qov_encoder();
    init_qov_decoder();
    init_qov_streaming();
    init_qov_streaming_decoder();
    init_qov_adaptation();
    init_qoa();
    init_dct();
    init_dct_decode();
    init_motion();
    init_exp_golomb();
    init_range_coder();
    init_color_utils();
    init_lz4();
  }
});

// ../../packages/editor/src/playback.ts
function paintRects(edl, width, height) {
  const videoLanes = Math.max(1, edl.lanes.video);
  const rects = [];
  for (let i = 0; i < videoLanes; i++) {
    if (i === 0) {
      rects.push({ x: 0, y: 0, width, height });
    } else {
      const insetWidth = Math.round(width / 4);
      const insetHeight = Math.round(height / 4);
      const slot = i - 1;
      rects.push({
        x: width - insetWidth - 8,
        y: 8 + slot * (insetHeight + 8),
        width: insetWidth,
        height: insetHeight
      });
    }
  }
  return rects;
}
function keyOf(seg) {
  const source = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.shareId}`;
  return `${seg.lane.kind}:${seg.lane.index}:${source}:${seg.startUs}:${seg.fromUs}-${seg.toUs}`;
}
var EditPlaybackDirector, EditPlaybackClock;
var init_playback = __esm({
  "../../packages/editor/src/playback.ts"() {
    "use strict";
    init_src2();
    EditPlaybackDirector = class {
      constructor(edl, factory) {
        this.edl = edl;
        this.factory = factory;
      }
      active = /* @__PURE__ */ new Map();
      /** Players to paint/schedule at `us`, after activating/deactivating. */
      tick(us) {
        const wanted = segmentsActiveAt(this.edl, us);
        const wantedKeys = new Set(wanted.map((seg) => keyOf(seg)));
        for (const [key, player] of this.active) {
          if (!wantedKeys.has(key)) {
            player.dispose();
            this.active.delete(key);
          }
        }
        for (const seg of wanted) {
          const key = keyOf(seg);
          if (this.active.has(key)) continue;
          const player = this.factory(seg);
          if (player === null) continue;
          player.seek(us - seg.startUs + seg.fromUs);
          this.active.set(key, player);
        }
        return [...this.active.values()];
      }
      /** Disposes everything (pause/teardown). */
      dispose() {
        for (const player of this.active.values()) player.dispose();
        this.active.clear();
      }
      get activeCount() {
        return this.active.size;
      }
    };
    EditPlaybackClock = class {
      positionUs = 0;
      lastNowMs = null;
      _playing = false;
      durationUs;
      constructor(edl) {
        this.durationUs = timelineDurationUs(edl);
      }
      get playing() {
        return this._playing;
      }
      get position() {
        return this.positionUs;
      }
      get duration() {
        return this.durationUs;
      }
      play() {
        if (this.durationUs === 0) return;
        this._playing = true;
        this.lastNowMs = null;
      }
      pause() {
        this._playing = false;
      }
      seek(us) {
        this.positionUs = Math.max(0, Math.min(us, this.durationUs));
        this.lastNowMs = null;
      }
      /** Advances by elapsed wall time; returns the new position. Reaching the
       * end pauses (replay-at-end is the user's re-press, clips precedent). */
      tick(nowMs2) {
        if (this._playing) {
          if (this.lastNowMs !== null) {
            this.positionUs += Math.round((nowMs2 - this.lastNowMs) * 1e3);
          }
          this.lastNowMs = nowMs2;
          if (this.positionUs >= this.durationUs) {
            this.positionUs = this.durationUs;
            this._playing = false;
          }
        }
        return this.positionUs;
      }
    };
  }
});

// ../../packages/editor/src/snap.ts
function snapTo(rawUs, targets, thresholdUs) {
  let best = rawUs;
  let bestDist = thresholdUs;
  for (const target of targets) {
    const dist = Math.abs(target - rawUs);
    if (dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }
  return best;
}
function snapTargets(segments, dragged, durationUs, playheadUs, secondStepUs = 1e6) {
  const targets = [playheadUs, 0];
  for (let t = stepCeil(secondStepUs); t <= durationUs + secondStepUs; t += secondStepUs) targets.push(t);
  for (const seg of segments) {
    if (seg === dragged) continue;
    targets.push(seg.startUs, seg.startUs + (seg.toUs - seg.fromUs));
  }
  return targets;
}
function stepCeil(step) {
  return step;
}
function snapThresholdUs(pixels, pxPerUs) {
  return pxPerUs > 0 ? Math.round(pixels / pxPerUs) : 0;
}
var init_snap = __esm({
  "../../packages/editor/src/snap.ts"() {
    "use strict";
  }
});

// ../../packages/editor/src/history.ts
var HistoryStack;
var init_history = __esm({
  "../../packages/editor/src/history.ts"() {
    "use strict";
    HistoryStack = class {
      constructor(initial, cap = 100) {
        this.cap = cap;
        if (cap < 1) throw new Error("history cap must be \u2265 1");
        this.stack = [initial];
        this.index = 0;
      }
      stack;
      index;
      get canUndo() {
        return this.index > 0;
      }
      get canRedo() {
        return this.index < this.stack.length - 1;
      }
      get current() {
        return this.stack[this.index];
      }
      /** Call after a completed mutation with the new state. Anything after the
       * current position (a redo branch) is discarded; the oldest state drops
       * when the cap is reached. */
      commit(next) {
        if (next === this.stack[this.index]) return;
        this.stack.splice(this.index + 1);
        this.stack.push(next);
        while (this.stack.length > this.cap) this.stack.shift();
        this.index = this.stack.length - 1;
      }
      /** Steps back and returns that state, or null at the oldest end. */
      undo() {
        if (!this.canUndo) return null;
        this.index--;
        return this.stack[this.index];
      }
      /** Steps forward and returns that state, or null at the newest end. */
      redo() {
        if (!this.canRedo) return null;
        this.index++;
        return this.stack[this.index];
      }
    };
  }
});

// ../../packages/editor/src/export.ts
function renderPlan(edl, fps) {
  const durationUs = maxEndUs(edl);
  const frameCount = Math.max(0, Math.ceil(durationUs / 1e6 * fps));
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const us = Math.round(i * 1e6 / fps);
    const layers = segmentsActiveAt(edl, us).filter((seg) => seg.lane.kind === "video").slice().sort((a, b) => a.lane.index - b.lane.index).map((segment) => ({
      segment,
      sourceUs: segment.fromUs + (us - segment.startUs),
      alpha: layerAlpha(segment, us)
    }));
    frames.push({ us, layers, overlays: overlaysActiveAt(edl, us) });
  }
  return frames;
}
function layerAlpha(seg, us) {
  let alpha = 1;
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  if (seg.fadeInUs !== void 0 && seg.fadeInUs > 0) {
    alpha *= Math.max(0, Math.min(1, rel / seg.fadeInUs));
  }
  if (seg.fadeOutUs !== void 0 && seg.fadeOutUs > 0) {
    alpha *= Math.max(0, Math.min(1, (span - rel) / seg.fadeOutUs));
  }
  if (seg.transition?.kind === "crossfade" && seg.transition.us > 0) {
    alpha *= Math.max(0, Math.min(1, (us - seg.startUs) / seg.transition.us));
  }
  return alpha;
}
function maxEndUs(edl) {
  const segmentEnd = edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
  return (edl.overlays ?? []).reduce((max, ov) => Math.max(max, ov.endUs), segmentEnd);
}
function audioMixdown(edl, rate) {
  return edl.segments.filter((seg) => seg.lane.kind === "audio").map((seg) => ({
    segment: seg,
    startSample: Math.round(seg.startUs / 1e6 * rate),
    endSample: Math.round((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6 * rate),
    sourceFromSample: Math.round(seg.fromUs / 1e6 * rate),
    sourceToSample: Math.round(seg.toUs / 1e6 * rate)
  }));
}
var QOV_END_MARKER;
var init_export = __esm({
  "../../packages/editor/src/export.ts"() {
    "use strict";
    init_src2();
    QOV_END_MARKER = new Uint8Array([
      255,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0
    ]);
  }
});

// ../../packages/editor/src/overlays.ts
function isFiniteNonNegative(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function validateOverlays(value) {
  const problems = [];
  if (!Array.isArray(value)) return ["overlays is not an array"];
  const overlays = value;
  for (const ov of overlays) {
    if (!ov || typeof ov !== "object") {
      problems.push("overlay is not an object");
      continue;
    }
    if (typeof ov.text !== "string" || ov.text.trim().length === 0) {
      problems.push("overlay text must be a non-empty string");
      continue;
    }
    if (!isFiniteNonNegative(ov.startUs) || !isFiniteNonNegative(ov.endUs) || ov.startUs >= ov.endUs) {
      problems.push(`overlay range invalid for '${ov.text.slice(0, 20)}'`);
      continue;
    }
    for (const field of ["x", "y"]) {
      const v = ov[field];
      if (v !== void 0 && !(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1)) {
        problems.push(`overlay ${field} must be a fraction in [0,1]`);
      }
    }
    if (ov.fontSize !== void 0 && !(typeof ov.fontSize === "number" && Number.isFinite(ov.fontSize) && ov.fontSize > 0)) {
      problems.push("overlay fontSize must be a positive number");
    }
    if (ov.color !== void 0 && typeof ov.color !== "string") {
      problems.push("overlay color must be a string");
    }
    if (ov.align !== void 0 && !ALIGNS.includes(ov.align)) {
      problems.push(`overlay align must be one of ${ALIGNS.join("/")}`);
    }
    if (ov.rotation !== void 0 && !(typeof ov.rotation === "number" && Number.isFinite(ov.rotation))) {
      problems.push("overlay rotation must be a finite number");
    }
    if (ov.fontFamily !== void 0 && typeof ov.fontFamily !== "string") {
      problems.push("overlay fontFamily must be a string");
    }
  }
  return problems;
}
function overlaysActiveAt(edl, us) {
  return (edl.overlays ?? []).filter((ov) => us >= ov.startUs && us < ov.endUs);
}
function overlayLines(text) {
  return text.split("\n");
}
function overlayLayout(overlay, width, height, us) {
  if (us < overlay.startUs || us >= overlay.endUs) return null;
  const scale = height / REF_HEIGHT;
  return {
    text: overlay.text,
    x: (overlay.x ?? OVERLAY_DEFAULTS.x) * width,
    y: (overlay.y ?? OVERLAY_DEFAULTS.y) * height,
    fontPx: (overlay.fontSize ?? OVERLAY_DEFAULTS.fontSize) * scale,
    color: overlay.color ?? OVERLAY_DEFAULTS.color,
    align: overlay.align ?? OVERLAY_DEFAULTS.align,
    rotation: overlay.rotation ?? OVERLAY_DEFAULTS.rotation,
    fontFamily: overlay.fontFamily ?? OVERLAY_DEFAULTS.fontFamily
  };
}
function overlayBounds(overlay, width, height, us, measure) {
  const lay = overlayLayout(overlay, width, height, us);
  if (lay === null) return null;
  const lines = overlayLines(lay.text);
  const lineHeightPx = lay.fontPx * OVERLAY_LINE_HEIGHT;
  const blockHeight = lines.length * lineHeightPx;
  const laid = lines.map((text, i) => ({
    text,
    centerY: (i + 0.5) * lineHeightPx,
    width: measure(text, lay.fontPx, lay.fontFamily)
  }));
  const blockWidth = laid.reduce((max, l) => Math.max(max, l.width), 0);
  const left = lay.align === "left" ? lay.x : lay.align === "right" ? lay.x - blockWidth : lay.x - blockWidth / 2;
  return {
    left,
    top: lay.y - blockHeight / 2,
    width: blockWidth,
    height: blockHeight,
    anchorX: lay.x,
    anchorY: lay.y,
    rotation: lay.rotation,
    lines: laid
  };
}
function overlayHitTest(overlays, px, py, width, height, us, measure) {
  const PAD = 4;
  for (let i = overlays.length - 1; i >= 0; i--) {
    const b = overlayBounds(overlays[i], width, height, us, measure);
    if (b === null) continue;
    const dx = px - b.anchorX;
    const dy = py - b.anchorY;
    const rad = -b.rotation * Math.PI / 180;
    const u = dx * Math.cos(rad) - dy * Math.sin(rad);
    const v = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (u >= b.left - b.anchorX - PAD && u <= b.left - b.anchorX + b.width + PAD && v >= b.top - b.anchorY - PAD && v <= b.top - b.anchorY + b.height + PAD) {
      return overlays[i];
    }
  }
  return null;
}
function truncateLabel(label, maxChars) {
  if (label.length <= maxChars) return label;
  if (maxChars <= 1) return "\u2026";
  return label.slice(0, maxChars - 1) + "\u2026";
}
var OVERLAY_DEFAULTS, ALIGNS, REF_HEIGHT, OVERLAY_LINE_HEIGHT;
var init_overlays = __esm({
  "../../packages/editor/src/overlays.ts"() {
    "use strict";
    OVERLAY_DEFAULTS = {
      x: 0.5,
      y: 0.9,
      fontSize: 24,
      color: "#ffffff",
      align: "center",
      rotation: 0,
      fontFamily: "sans-serif"
    };
    ALIGNS = ["left", "center", "right"];
    REF_HEIGHT = 360;
    OVERLAY_LINE_HEIGHT = 1.2;
  }
});

// ../../packages/editor/src/peaks.ts
function computePeaks(samples, fromSample, toSample, buckets) {
  const min = new Float32Array(buckets);
  const max = new Float32Array(buckets);
  if (buckets <= 0 || toSample <= fromSample) return { min, max };
  const span = toSample - fromSample;
  for (let b = 0; b < buckets; b++) {
    const start = fromSample + Math.floor(b * span / buckets);
    const end = fromSample + Math.floor((b + 1) * span / buckets);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[b] = lo === Infinity ? 0 : lo;
    max[b] = hi === -Infinity ? 0 : hi;
  }
  return { min, max };
}
function rmsWindow(samples, fromSample, toSample) {
  const start = Math.max(0, fromSample);
  const end = Math.min(samples.length, toSample);
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / (end - start));
}
var init_peaks = __esm({
  "../../packages/editor/src/peaks.ts"() {
    "use strict";
  }
});

// ../../packages/editor/src/classify.ts
function isVideoType(type) {
  return type >= 1 && type <= 3;
}
function classifyMedia(chunkTypes) {
  let video = false;
  let audio = false;
  for (const type of chunkTypes) {
    if (isVideoType(type)) video = true;
    else if (type === MEDIA_CHUNK_AUDIO) audio = true;
  }
  if (video && audio) return "mixed";
  if (audio) return "audio";
  return "video";
}
var MEDIA_CHUNK_AUDIO;
var init_classify = __esm({
  "../../packages/editor/src/classify.ts"() {
    "use strict";
    MEDIA_CHUNK_AUDIO = 16;
  }
});

// ../../packages/editor/src/index.ts
var src_exports2 = {};
__export(src_exports2, {
  EditPlaybackClock: () => EditPlaybackClock,
  EditPlaybackDirector: () => EditPlaybackDirector,
  HistoryStack: () => HistoryStack,
  MEDIA_CHUNK_AUDIO: () => MEDIA_CHUNK_AUDIO,
  OVERLAY_DEFAULTS: () => OVERLAY_DEFAULTS,
  OVERLAY_LINE_HEIGHT: () => OVERLAY_LINE_HEIGHT,
  QOV_END_MARKER: () => QOV_END_MARKER,
  audioMixdown: () => audioMixdown,
  clampSegmentToSource: () => clampSegmentToSource,
  classifyMedia: () => classifyMedia,
  computePeaks: () => computePeaks,
  crossfadeAlpha: () => crossfadeAlpha,
  fadeAlpha: () => fadeAlpha,
  overlayBounds: () => overlayBounds,
  overlayHitTest: () => overlayHitTest,
  overlayLayout: () => overlayLayout,
  overlayLines: () => overlayLines,
  overlaysActiveAt: () => overlaysActiveAt,
  paintRects: () => paintRects,
  renderPlan: () => renderPlan,
  rmsWindow: () => rmsWindow,
  segmentAt: () => segmentAt,
  segmentsActiveAt: () => segmentsActiveAt,
  snapTargets: () => snapTargets,
  snapThresholdUs: () => snapThresholdUs,
  snapTo: () => snapTo,
  sourceKey: () => sourceKey,
  timelineDurationUs: () => timelineDurationUs,
  truncateLabel: () => truncateLabel,
  validateEdl: () => validateEdl,
  validateOverlays: () => validateOverlays
});
function crossfadeAlpha(seg, us) {
  if (!seg.transition || seg.transition.us <= 0) return 1;
  return clamp01((us - seg.startUs) / seg.transition.us);
}
function fadeAlpha(seg, us) {
  const span = seg.toUs - seg.fromUs;
  const rel = us - seg.startUs;
  let alpha = 1;
  if (seg.fadeInUs !== void 0 && seg.fadeInUs > 0) {
    alpha *= clamp01(rel / seg.fadeInUs);
  }
  if (seg.fadeOutUs !== void 0 && seg.fadeOutUs > 0) {
    alpha *= clamp01((span - rel) / seg.fadeOutUs);
  }
  return alpha;
}
function clamp01(n) {
  return Math.max(0, Math.min(1, n));
}
function sourceKey(source) {
  return source.kind === "recording" ? `recording:${source.id}` : `clip:${source.shareId}`;
}
function isFiniteNonNegative2(n) {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function validateEdl(value, sourceDurationsUs) {
  const problems = [];
  const edl = value;
  if (edl === null || typeof edl !== "object") return ["EDL is not an object"];
  if (!edl.lanes || typeof edl.lanes !== "object") return ["EDL has no lanes"];
  if (!Number.isInteger(edl.lanes.video) || edl.lanes.video < 0) problems.push("video lane count invalid");
  if (!Number.isInteger(edl.lanes.audio) || edl.lanes.audio < 0) problems.push("audio lane count invalid");
  if (!Array.isArray(edl.segments)) {
    problems.push("segments is not an array");
    return problems;
  }
  const occupied = /* @__PURE__ */ new Map();
  for (const seg of edl.segments) {
    if (!seg || typeof seg !== "object") {
      problems.push("segment is not an object");
      continue;
    }
    const laneKind = seg.lane?.kind;
    if (laneKind !== "video" && laneKind !== "audio") {
      problems.push("segment lane kind invalid");
      continue;
    }
    if (!Number.isInteger(seg.lane.index) || seg.lane.index < 0 || seg.lane.index >= edl.lanes[laneKind]) {
      problems.push(`lane index ${seg.lane?.index} beyond ${laneKind} lane count`);
      continue;
    }
    if (!seg.source || seg.source.kind !== "recording" && seg.source.kind !== "clip") {
      problems.push("segment source invalid");
      continue;
    }
    if (seg.source.kind === "recording" && !Number.isInteger(seg.source.id)) {
      problems.push("recording id invalid");
      continue;
    }
    if (seg.source.kind === "clip" && typeof seg.source.shareId !== "string") {
      problems.push("clip share id invalid");
      continue;
    }
    if (!isFiniteNonNegative2(seg.fromUs) || !isFiniteNonNegative2(seg.toUs) || !isFiniteNonNegative2(seg.startUs)) {
      problems.push("segment times must be non-negative finite numbers");
      continue;
    }
    if (seg.fromUs >= seg.toUs) {
      problems.push("empty or reversed trim (fromUs >= toUs)");
      continue;
    }
    const span = seg.toUs - seg.fromUs;
    for (const [field, value2] of [["fadeInUs", seg.fadeInUs], ["fadeOutUs", seg.fadeOutUs]]) {
      if (value2 === void 0) continue;
      if (!isFiniteNonNegative2(value2) || value2 > span) {
        problems.push(`${field} must be within the segment span`);
      } else if (seg.fadeInUs !== void 0 && seg.fadeOutUs !== void 0 && seg.fadeInUs + seg.fadeOutUs > span) {
        problems.push("fadeIn + fadeOut exceed the segment span");
      }
    }
    const duration = sourceDurationsUs[sourceKey(seg.source)];
    if (duration !== void 0 && seg.toUs > duration) {
      problems.push(`trim beyond source duration (${seg.source.kind})`);
      continue;
    }
    const laneKey = `${laneKind}:${seg.lane.index}`;
    let overlapUs = 0;
    for (const other of occupied.get(laneKey) ?? []) {
      const otherEnd = other.startUs + (other.toUs - other.fromUs);
      if (seg.startUs < otherEnd && other.startUs < seg.startUs + (seg.toUs - seg.fromUs)) {
        overlapUs = Math.max(overlapUs, otherEnd - seg.startUs);
      }
    }
    const declared = seg.transition?.kind === "crossfade" && isFiniteNonNegative2(seg.transition.us) ? seg.transition.us : 0;
    if (seg.transition !== void 0 && (seg.transition.kind !== "crossfade" || declared <= 0)) {
      problems.push("unknown transition kind");
    }
    if (overlapUs > declared) {
      problems.push(`segments overlap on ${laneKey} (declared crossfade ${declared} \xB5s < overlap ${overlapUs} \xB5s)`);
    }
    if (declared > 0 && declared > seg.toUs - seg.fromUs) {
      problems.push("crossfade longer than the incoming segment");
    }
    occupied.set(laneKey, [...occupied.get(laneKey) ?? [], seg]);
  }
  if (edl.overlays !== void 0) {
    problems.push(...validateOverlays(edl.overlays));
  }
  return problems;
}
function timelineDurationUs(edl) {
  return edl.segments.reduce(
    (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
    0
  );
}
function segmentsActiveAt(edl, us) {
  return edl.segments.filter((seg) => {
    let endUs = seg.startUs + (seg.toUs - seg.fromUs);
    for (const follower of edl.segments) {
      if (follower === seg || follower.lane.kind !== seg.lane.kind || follower.lane.index !== seg.lane.index) continue;
      if (follower.transition?.kind !== "crossfade") continue;
      const followerOverlap = follower.startUs < endUs ? endUs - follower.startUs : 0;
      if (followerOverlap <= 0 || followerOverlap > follower.transition.us) continue;
      endUs = Math.max(endUs, follower.startUs + follower.transition.us);
    }
    return us >= seg.startUs && us < endUs;
  });
}
function segmentAt(edl, lane, us) {
  return segmentsActiveAt(edl, us).find(
    (seg) => seg.lane.kind === lane.kind && seg.lane.index === lane.index
  ) ?? null;
}
function clampSegmentToSource(seg, sourceDurationUs) {
  return { ...seg, toUs: Math.min(seg.toUs, sourceDurationUs) };
}
var init_src2 = __esm({
  "../../packages/editor/src/index.ts"() {
    "use strict";
    init_playback();
    init_snap();
    init_history();
    init_export();
    init_overlays();
    init_peaks();
    init_overlays();
    init_classify();
  }
});

// mixed_browser.ts
var import_node_child_process = require("node:child_process");
var crypto = __toESM(require("node:crypto"), 1);
var http = __toESM(require("node:http"), 1);

// ../../packages/protocol/src/line.ts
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
    if (value.length === 0) throw new ControlLineFormatError(`empty k=v value in '${token}'`);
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
  join(room, name) {
    return name ? `JOIN ${room} name=${encodeURIComponent(name)}` : `JOIN ${room}`;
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
  /** Per-channel permissions (channel-permissions_20260923): read a
   * room's action thresholds (member-visible). */
  settings(room) {
    return `SETTINGS room=${encodeURIComponent(room)}`;
  },
  /** Change a room's thresholds (effective room admin gated). */
  settingsSet(room, post, voice) {
    return `SETTINGS_SET room=${encodeURIComponent(room)} post=${post} voice=${voice}`;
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
      return { kind: "msg", from, tsMs, text, user };
    }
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
    case "PUBS": {
      const raw = parsed.args["entries"] ?? "";
      const entries = raw.length === 0 ? [] : raw.split(",").map((entry) => {
        const parts = entry.split(":");
        const [name, sid, media] = parts;
        const rawRung = parts[3];
        const rung = rawRung === "1" || rawRung === "2" ? Number(rawRung) : null;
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
      const rung = rawRung === "1" || rawRung === "2" ? Number(rawRung) : null;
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
        you: parsed.args["you"] ?? "member"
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

// ../../packages/protocol/src/auth.ts
var AuthError = class extends Error {
};
var SessionKeys = {
  session: "qord.session",
  name: "qord.name"
};
var webSocketFactory = (url) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  ws.onopen = () => resolve({
    send: (line) => ws.send(line + "\n"),
    onLine: (handler) => {
      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string") return;
        for (const line of ev.data.split("\n")) {
          if (line.length > 0) handler(line);
        }
      };
    },
    onError: (handler) => {
      ws.onerror = () => handler(new Error("WebSocket connection failed"));
    },
    close: () => ws.close()
  });
  ws.onerror = () => reject(new Error("WebSocket connection failed"));
});
var AuthFlow = class {
  constructor(store, factory, wsUrl) {
    this.store = store;
    this.factory = factory;
    this.wsUrl = wsUrl;
  }
  /** The stored session token, or null when this device never claimed one. */
  storedSession() {
    return this.store.get(SessionKeys.session);
  }
  /** Stored display name from the last claim (used as the JOIN default). */
  storedName() {
    return this.store.get(SessionKeys.name);
  }
  /** Claims an invite (or the bootstrap token) into an account, persists the
   * session, and resolves the identity. Server ERRs — e.g. a taken
   * discriminator — reject with AuthError and persist nothing, so the invite
   * stays burnable for a corrected retry. */
  async claim(invite, name, room, discrim, timeoutMs = 5e3) {
    const socket = await this.factory(this.wsUrl);
    try {
      const identity = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new AuthError("timed out waiting for CLAIMED")), timeoutMs);
        socket.onLine((line) => {
          const ev = parseServerLine(line);
          if (ev.kind === "claimed") {
            clearTimeout(timer);
            resolve({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role, session: ev.session });
          } else if (ev.kind === "err") {
            clearTimeout(timer);
            reject(new AuthError(ev.reason));
          }
        });
        socket.send(Verbs.claim(invite, name, room, discrim));
      });
      this.store.set(SessionKeys.session, identity.session);
      this.store.set(SessionKeys.name, identity.name);
      return identity;
    } finally {
      socket.close();
    }
  }
  /** Clears the stored session (current device only; the account survives). */
  logout() {
    this.store.remove(SessionKeys.session);
    this.store.remove(SessionKeys.name);
  }
  /** Revokes a session server-side, then clears the local copy. Token
   * possession authorizes the revocation; resolves to false when the server
   * rejected it (e.g. already dead) — the local logout happens regardless. */
  async logoutEverywhere(session) {
    const token = session ?? this.store.get(SessionKeys.session);
    let revoked = false;
    if (token) {
      try {
        const socket = await this.factory(this.wsUrl);
        try {
          revoked = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new AuthError("timed out")), 5e3);
            socket.onLine((line) => {
              const ev = parseServerLine(line);
              if (ev.kind === "ok") {
                clearTimeout(timer);
                resolve(true);
              } else if (ev.kind === "err") {
                clearTimeout(timer);
                reject(new AuthError(ev.reason));
              }
            });
            socket.send(Verbs.sessionRevoke(token));
          });
        } finally {
          socket.close();
        }
      } catch {
      }
    }
    this.logout();
    return revoked;
  }
};

// ../../packages/protocol/src/recordings.ts
var KEYFRAME_CHUNK = 1;
var END_CHUNK = 255;
function clipByteRange(chunks, startUs, endUs) {
  let startChunk = null;
  let endChunk = null;
  for (const chunk of chunks) {
    if (chunk.type === END_CHUNK) break;
    if (chunk.timestamp <= startUs && chunk.type === KEYFRAME_CHUNK) startChunk = chunk;
    if (chunk.timestamp <= endUs) endChunk = chunk;
  }
  if (startChunk === null || endChunk === null || endChunk.timestamp < startUs) return null;
  const headerSize = chunks[0]?.offset ?? 0;
  const from = startChunk.offset;
  const to = endChunk.offset + endChunk.size;
  if (to <= from) return null;
  return { from, to, headerSize };
}

// mixed_browser.ts
var WS_URL = process.env.QORD_WS ?? "ws://127.0.0.1:8099/ws";
var HTTP_BASE = WS_URL.replace("ws://", "http://").replace("/ws", "");
var BOOT_TOKEN = process.argv[2] ?? "";
var DEBUG_PORT = 9333;
var BROWSER_NAME = "camuser";
var RECORD_MS = 7e3;
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
var memoryStore = { get: () => null, set: () => {
}, remove: () => {
} };
function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (c) => data += c);
      res.on("end", () => resolve(data));
    }).on("error", reject);
  });
}
var CdpWs = class _CdpWs {
  socket = null;
  buffer = Buffer.alloc(0);
  pending = /* @__PURE__ */ new Map();
  nextId = 1;
  static connect(wsUrl) {
    const ws = new _CdpWs();
    return ws.open(wsUrl).then(() => ws);
  }
  open(wsUrl) {
    const u = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString("base64");
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: u.hostname,
        port: Number(u.port || 80),
        path: `${u.pathname}${u.search}`,
        headers: {
          Host: u.host,
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13"
        }
      });
      req.on("upgrade", (_res, socket) => {
        this.socket = socket;
        socket.on("data", (c) => this.feed(c));
        resolve();
      });
      req.on("response", () => reject(new Error("devtools ws: no upgrade")));
      req.on("error", reject);
      req.end();
    });
  }
  evaluate(expression, timeoutMs = 1e4) {
    return this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, timeoutMs).then((res) => {
      const { result, exceptionDetails } = res;
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails)}`);
      }
      return result?.value;
    });
  }
  send(method, params, timeoutMs = 1e4) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, resolve);
      const payload = Buffer.from(JSON.stringify({ id, method, params }));
      try {
        this.frame(payload, 1);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`devtools ws: ${method} timed out`));
      }, timeoutMs);
    });
  }
  frame(payload, opcode) {
    if (!this.socket) throw new Error("devtools ws: not connected");
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
      header = Buffer.from([128 | opcode, 128 | payload.length]);
    } else {
      header = Buffer.alloc(4);
      header[0] = 128 | opcode;
      header[1] = 128 | 126;
      header.writeUInt16BE(payload.length, 2);
    }
    const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  feed(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (; ; ) {
      const buf = this.buffer;
      if (buf.length < 2) return;
      const opcode = buf[0] & 15;
      let len = buf[1] & 127;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (buf.length < offset + len) return;
      const payload = buf.subarray(offset, offset + len);
      this.buffer = buf.subarray(offset + len);
      if (opcode === 9) {
        this.frame(payload, 10);
        continue;
      }
      if (opcode !== 1) continue;
      const msg = JSON.parse(payload.toString());
      if (typeof msg.id === "number" && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg.result);
        this.pending.delete(msg.id);
      }
    }
  }
  close() {
    this.socket?.destroy();
    this.socket = null;
  }
};
var RawControl = class _RawControl {
  ws;
  buffer = "";
  waiters = [];
  seen = [];
  constructor() {
    this.ws = new WebSocket(WS_URL);
  }
  static open() {
    const conn = new _RawControl();
    return new Promise((resolve, reject) => {
      conn.ws.onopen = () => resolve(conn);
      conn.ws.onerror = () => reject(new Error("raw control connect failed"));
    });
  }
  send(line) {
    this.ws.send(line + "\n");
  }
  forget() {
    this.seen = [];
  }
  expect(prefix, ms = 8e3) {
    const backlogAt = this.seen.findIndex((l) => prefix.test(l));
    if (backlogAt >= 0) return Promise.resolve(this.seen.splice(backlogAt, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { prefix, resolve };
      this.waiters.push(waiter);
      setTimeout(() => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`timeout waiting for ${prefix}`));
      }, ms);
    });
  }
  start() {
    this.ws.onmessage = (ev) => {
      this.buffer += String(ev.data);
      let at;
      while ((at = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, at).trim();
        this.buffer = this.buffer.slice(at + 1);
        if (!line) continue;
        this.seen.push(line);
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i].prefix.test(line)) {
            const [w] = this.waiters.splice(i, 1);
            const bAt = this.seen.indexOf(line);
            if (bAt >= 0) this.seen.splice(bAt, 1);
            w.resolve(line);
            break;
          }
        }
      }
    };
  }
};
async function pubsSnapshot(ownerSession) {
  const obs = await RawControl.open();
  obs.start();
  obs.send("JOIN vc:general name=observer");
  obs.send(`AUTH ${ownerSession}`);
  const line = await obs.expect(/^PUBS( entries=)?/);
  const entries = line.startsWith("PUBS entries=") ? line.slice("PUBS entries=".length).split(",").filter((e) => e.length > 0) : [];
  obs.send("BYE");
  return entries;
}
var PAGE_HELPERS = `
window.__qg = {
  setInput(sel, value) {
    const el = document.querySelector(sel);
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  },
  clickText(text) {
    const el = [...document.querySelectorAll('button, li')].find(
      (b) => b.textContent && b.textContent.trim().toLowerCase() === text);
    if (!el) return false;
    el.click();
    return true;
  },
  waitFor(predSource, timeoutMs) {
    const pred = new Function('return (' + predSource + ')')();
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const tick = () => {
        let ok = false;
        try { ok = pred(); } catch (e) { reject(new Error(String(e))); return; }
        if (ok) { resolve(true); return; }
        if (Date.now() > deadline) { reject(new Error('page wait timeout: ' + predSource)); return; }
        setTimeout(tick, 250);
      };
      tick();
    });
  },
};
true;
`;
async function pollPage(ws, expression, label, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await ws.evaluate(expression);
    if (last && last !== "false") return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`page poll timeout: ${label} (last: ${String(last)})`);
}
function launchChrome() {
  return (0, import_node_child_process.spawn)(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/qord-mixed-browser-${process.pid}`,
    "--no-first-run",
    `${HTTP_BASE}/`
  ], { stdio: "ignore" });
}
async function main() {
  console.log("Mixed browser gate: real Chrome (fake devices) \u2192 combined publish \u2192 record \u2192 decode");
  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await auth.claim(BOOT_TOKEN, "opa", "general");
  check(owner.session.startsWith("ses_"), "bootstrap claim returns an owner session");
  const conn = await RawControl.open();
  conn.start();
  conn.send("JOIN general name=opa");
  conn.send(`AUTH ${owner.session}`);
  await conn.expect(/^OK/);
  await conn.expect(/^IDENT/);
  conn.send("INVITE_MINT room=general uses=1");
  const invite = / token=(\S+)/.exec(await conn.expect(/^INVITE /))?.[1] ?? "";
  check(invite.startsWith("inv_"), "invite minted for the browser user");
  conn.send("INVITE_MINT room=vc:general uses=1");
  const vcInvite = / token=(\S+)/.exec(await conn.expect(/^INVITE /))?.[1] ?? "";
  check(vcInvite.startsWith("inv_"), "vc:general invite minted");
  const vc = await RawControl.open();
  vc.start();
  vc.send("JOIN vc:general name=opa");
  vc.send(`AUTH ${owner.session}`);
  await vc.expect(/^ERR/);
  vc.send(`AUTH ${vcInvite}`);
  await vc.expect(/^OK/);
  try {
    await vc.expect(/^IDENT/);
  } catch (e) {
    const seen = vc.seen;
    throw new Error(`vc auth IDENT timeout; lines seen: ${JSON.stringify(seen.slice(0, 20))}`);
  }
  const chrome = launchChrome();
  try {
    let page = null;
    const deadline = Date.now() + 25e3;
    while (Date.now() < deadline && !page) {
      try {
        const targets = JSON.parse(await httpGet(`http://127.0.0.1:${DEBUG_PORT}/json/list`));
        page = targets.find((t) => t.type === "page" && t.url.startsWith(HTTP_BASE)) ?? null;
      } catch {
      }
      if (!page) await new Promise((r) => setTimeout(r, 400));
    }
    check(page !== null, "chrome opened the web client");
    if (!page) throw new Error("no page target");
    const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
    check(
      await ws.evaluate(`typeof AudioEncoder !== 'undefined'`) === true,
      "page has WebCodecs AudioEncoder (opus path available)"
    );
    await ws.evaluate(PAGE_HELPERS);
    await pollPage(
      ws,
      `window.__qg && document.querySelector('input[placeholder="alice"]') !== null`,
      "login form",
      15e3
    );
    await ws.evaluate(`window.__qg.setInput('input[placeholder="alice"]', '${BROWSER_NAME}')`);
    await ws.evaluate(`window.__qg.setInput('input[placeholder="tok_\u2026 / inv_\u2026"]', '${invite}')`);
    await ws.evaluate(`window.__qg.clickText('claim invite & join')`);
    await pollPage(ws, `document.querySelector('.voice-channel') !== null`, "chat view", 15e3);
    check(true, "browser user claimed the invite and joined general");
    await ws.evaluate(`window.__qg.clickText('\u{1F50A} voice \u2014 join')`);
    await pollPage(
      ws,
      `document.querySelector('button') && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'camera on')`,
      "voice panel",
      15e3
    );
    await pollPage(ws, `typeof window.__qordSession === 'object' && window.__qordSession !== null`, "session debug hook", 1e4);
    await ws.evaluate(`window.__vs='(none)'; window.__qordSession.subscribe(s => { window.__vs = JSON.stringify({ error: s.error, cameraOn: s.cameraOn }); }); true;`);
    await ws.evaluate(`window.__qg.clickText('camera on')`);
    try {
      await pollPage(
        ws,
        `window.__qordSession && window.__qordSession.publishedVideoSids && window.__qordSession.publishedVideoSids.length === 1`,
        "combined publish (exactly one video sid)",
        12e3
      );
    } catch {
      const mirror = await ws.evaluate(`window.__vs`);
      console.log(`    combined publish wait failed (mirror: ${mirror}) \u2014 retrying click`);
      if (!mirror.includes('"cameraOn":true')) {
        await ws.evaluate(`window.__qg.clickText('camera on')`);
      }
      await pollPage(
        ws,
        `window.__qordSession && window.__qordSession.publishedVideoSids && window.__qordSession.publishedVideoSids.length === 1`,
        "combined publish retry",
        12e3
      );
    }
    const combinedSid = await ws.evaluate(`window.__qordSession.publishedVideoSids[0]`);
    check(Number.isInteger(combinedSid) && combinedSid > 0, `combined publish is ONE video sid (${combinedSid})`);
    const entries = await pubsSnapshot(owner.session);
    const mine = entries.filter((e) => e.startsWith(`${BROWSER_NAME}:`));
    check(mine.length === 1, `PUBS shows exactly one entry for ${BROWSER_NAME} (${mine.join(" ")})`);
    check(mine[0]?.includes(":video:"), `the entry is the video publication (${mine[0]})`);
    check(mine[0]?.endsWith(":1"), `the entry is the native rung (${mine[0]})`);
    await new Promise((r) => setTimeout(r, 800));
    vc.send(`RECORD_START sid=${combinedSid}`);
    const startedLine = await vc.expect(new RegExp(`RECORDING rec=\\d+ sid=${combinedSid} state=started|^ERR `));
    if (startedLine.startsWith("ERR")) throw new Error(`RECORD_START refused: ${startedLine}`);
    const recId = Number(/rec=(\d+)/.exec(startedLine)?.[1]);
    check(Number.isInteger(recId), `recording ${recId} opened on the combined sid`);
    await new Promise((r) => setTimeout(r, RECORD_MS));
    vc.send(`RECORD_STOP sid=${combinedSid}`);
    await vc.expect(new RegExp(`RECORDING rec=${recId} sid=${combinedSid} state=stopped`));
    check(true, `recorded ${RECORD_MS / 1e3}s of the combined stream`);
    const res = await fetch(`${HTTP_BASE}/recordings/${recId}?token=${owner.session}`);
    check(res.status === 200, `member token fetches recording ${recId}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const bdec = new (await Promise.resolve().then(() => (init_src(), src_exports))).QovStreamingDecoder({
      getSize: () => bytes.length,
      read: async (o, l) => bytes.subarray(o, o + l),
      isAvailable: (o, l) => o + l <= bytes.length,
      getLoadedSize: () => bytes.length,
      isComplete: () => true
    });
    await bdec.parseHeader();
    await bdec.buildIndex(false);
    const chunks = bdec.getFileStats()?.chunks ?? [];
    const audioChunks = chunks.filter((c) => c.type === 16);
    check(
      audioChunks.length >= 20,
      `combined recording interleaves audio chunks (${audioChunks.length} over ${RECORD_MS} ms)`
    );
    check(bdec.frameCount >= 30, `combined recording indexes video frames (${bdec.frameCount})`);
    const first = await bdec.decodeFrame(0);
    check(first !== null, "combined recording first frame decodes");
    const last = await bdec.decodeFrame(bdec.frameCount - 1);
    check(last !== null, "combined recording last frame decodes (keyframe seek across audio)");
    check(
      (await Promise.resolve().then(() => (init_src2(), src_exports2))).classifyMedia(chunks.map((c) => c.type)) === "mixed",
      "combined recording classifies mixed"
    );
    await ws.evaluate(`window.__qg.clickText('camera off')`);
    await pollPage(ws, `window.__qordSession.publishedVideoSids.length === 0`, "camera off", 15e3);
    await ws.evaluate(`window.__qg.clickText('survival mode')`);
    await ws.evaluate(`window.__qg.clickText('camera on')`);
    await pollPage(ws, `window.__qordSession.publishedVideoSids.length === 1`, "survival publish", 2e4);
    const survivalSid = await ws.evaluate(`window.__qordSession.publishedVideoSids[0]`);
    const mine2 = (await pubsSnapshot(owner.session)).filter((e) => e.startsWith(`${BROWSER_NAME}:`));
    check(mine2.some((e) => e.includes(":video:2")), `survival publishes the video-only low rung (${mine2.join(" ")})`);
    check(mine2.some((e) => e.endsWith(":audio")), `survival keeps the mic on its own audio sid (${mine2.join(" ")})`);
    await new Promise((r) => setTimeout(r, 800));
    vc.send(`RECORD_START sid=${survivalSid}`);
    const started2 = await vc.expect(new RegExp(`RECORDING rec=\\d+ sid=${survivalSid} state=started|^ERR `));
    if (started2.startsWith("ERR")) throw new Error(`RECORD_START refused: ${started2}`);
    const recId2 = Number(/rec=(\d+)/.exec(started2)?.[1]);
    await new Promise((r) => setTimeout(r, 4e3));
    vc.send(`RECORD_STOP sid=${survivalSid}`);
    await vc.expect(new RegExp(`RECORDING rec=${recId2} sid=${survivalSid} state=stopped`));
    const res2 = await fetch(`${HTTP_BASE}/recordings/${recId2}?token=${owner.session}`);
    const bytes2 = new Uint8Array(await res2.arrayBuffer());
    const { classifyMedia: classifyMedia2 } = await Promise.resolve().then(() => (init_src2(), src_exports2));
    const { QovStreamingDecoder: QovStreamingDecoder2 } = await Promise.resolve().then(() => (init_src(), src_exports));
    const dec = new QovStreamingDecoder2({
      getSize: () => bytes2.length,
      read: async (o, l) => bytes2.subarray(o, o + l),
      isAvailable: (o, l) => o + l <= bytes2.length,
      getLoadedSize: () => bytes2.length,
      isComplete: () => true
    });
    await dec.parseHeader();
    await dec.buildIndex(false);
    const stats2 = dec.getFileStats();
    check(
      classifyMedia2((stats2?.chunks ?? []).map((c) => c.type)) === "video",
      "survival recording classifies plain video (topology unchanged)"
    );
    const durationUs = chunks.reduce((m, c) => Math.max(m, c.timestamp), 0);
    const firstKeyUs = chunks.find((c) => c.type === 1)?.timestamp ?? 0;
    const clipRange = clipByteRange(
      chunks.map((c) => ({ offset: c.offset, size: c.size, timestamp: c.timestamp, type: c.type })),
      firstKeyUs,
      durationUs
    );
    check(clipRange !== null, "clip range resolves over the mixed recording");
    let clipShare = "";
    if (clipRange) {
      const clipBytes = new Uint8Array(clipRange.headerSize + clipRange.to - clipRange.from);
      clipBytes.set(bytes.subarray(0, clipRange.headerSize), 0);
      clipBytes.set(bytes.subarray(clipRange.from, clipRange.to), clipRange.headerSize);
      const up = await fetch(
        `${HTTP_BASE}/recordings/${recId}/clips?token=${owner.session}&duration_ms=${Math.round(durationUs / 1e3)}`,
        { method: "POST", headers: { "content-type": "application/octet-stream" }, body: clipBytes }
      );
      check(up.status === 201, `mixed clip uploaded (HTTP ${up.status})`);
      clipShare = (await up.json()).shareId ?? "";
    }
    const editRes = await fetch(
      `${HTTP_BASE}/edits?token=${owner.session}&room=${encodeURIComponent("vc:general")}&title=mixed%20gate`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lanes: { video: 1, audio: 1 }, segments: [] })
      }
    );
    check(editRes.status === 201, `edit created (HTTP ${editRes.status})`);
    const editId2 = (await editRes.json()).id ?? 0;
    await ws.evaluate(`location.href = '/c/${clipShare}'`);
    await pollPage(ws, `document.getElementById('stage') !== null`, "/c page", 15e3);
    await ws.evaluate(`document.getElementById('play')?.click()`);
    await pollPage(ws, `(() => {
      const c = document.getElementById('stage');
      if (!c || c.width === 0) return false;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 400) sum += d[i];
      return sum > 0;
    })()`, "/c canvas has painted content", 15e3);
    check(true, "clip player paints the mixed clip");
    await ws.evaluate(`location.href = '/edit/${editId2}'`);
    await pollPage(ws, `document.querySelector('#source-list .chip.mixed') !== null`, "editor catalog mixed chip", 3e4);
    check(true, "editor catalog shows the mixed source");
    await ws.evaluate(`document.querySelector('#source-list li .chip.mixed')?.closest('li')?.click()`);
    await pollPage(
      ws,
      `window.__qordEditor && window.__qordEditor.edl && window.__qordEditor.edl.segments.length === 2`,
      "mixed add places both segments",
      1e4
    );
    const lanes = await ws.evaluate(`window.__qordEditor.edl.segments.map((s) => s.lane.kind).sort().join('+')`);
    check(lanes === "audio+video", `segments land on both lanes (${lanes})`);
    ws.close();
  } finally {
    chrome.kill();
  }
  await conn.expect(/__never__/, 1).catch(() => {
  });
  console.log(failures === 0 ? "MIXED BROWSER GATE GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error("browser gate failed:", e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
);
