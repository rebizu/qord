"use strict";
(() => {
  // packages/editor/src/playback.ts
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
  var EditPlaybackDirector = class {
    constructor(edl, factory) {
      this.edl = edl;
      this.factory = factory;
    }
    edl;
    factory;
    live = /* @__PURE__ */ new Map();
    /** Players to paint/schedule at `us`, after activating/deactivating. */
    tick(us) {
      const wanted = segmentsActiveAt(this.edl, us);
      const wantedKeys = new Set(wanted.map((seg) => keyOf(seg)));
      for (const [key, player] of this.live) {
        if (!wantedKeys.has(key)) {
          player.dispose();
          this.live.delete(key);
        }
      }
      for (const seg of wanted) {
        const key = keyOf(seg);
        if (this.live.has(key)) continue;
        const player = this.factory(seg);
        if (player === null) continue;
        player.seek(us - seg.startUs + seg.fromUs);
        this.live.set(key, player);
      }
      return [...this.live.values()];
    }
    /** Disposes everything (pause/teardown). */
    dispose() {
      for (const player of this.live.values()) player.dispose();
      this.live.clear();
    }
    get activeCount() {
      return this.live.size;
    }
    /** The live players in tick order (editor-share-mix_20261001 phase 4):
     * the browser audio-chain assertions and debug hooks read them. */
    get active() {
      return [...this.live.values()];
    }
  };
  function keyOf(seg) {
    const source = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.shareId}`;
    return `${seg.lane.kind}:${seg.lane.index}:${source}:${seg.startUs}:${seg.fromUs}-${seg.toUs}`;
  }
  var EditPlaybackClock = class {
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
    tick(nowMs) {
      if (this._playing) {
        if (this.lastNowMs !== null) {
          this.positionUs += Math.round((nowMs - this.lastNowMs) * 1e3);
        }
        this.lastNowMs = nowMs;
        if (this.positionUs >= this.durationUs) {
          this.positionUs = this.durationUs;
          this._playing = false;
        }
      }
      return this.positionUs;
    }
  };

  // packages/editor/src/export.ts
  var QOV_END_MARKER = new Uint8Array([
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

  // packages/editor/src/overlays.ts
  function isFiniteNonNegative(n) {
    return typeof n === "number" && Number.isFinite(n) && n >= 0;
  }
  var OVERLAY_FONT_STACKS = {
    sans: "sans-serif",
    serif: "Georgia, serif",
    mono: "monospace"
  };
  var OVERLAY_DEFAULTS = {
    x: 0.5,
    y: 0.9,
    fontSize: 24,
    color: "#ffffff",
    align: "center",
    rotation: 0,
    fontFamily: "sans-serif"
  };
  var ALIGNS = ["left", "center", "right"];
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
      if (ov.opacity !== void 0 && !(typeof ov.opacity === "number" && Number.isFinite(ov.opacity) && ov.opacity >= 0 && ov.opacity <= 1)) {
        problems.push("overlay opacity must be a fraction in [0,1]");
      }
      if (ov.maxWidth !== void 0 && !(typeof ov.maxWidth === "number" && Number.isFinite(ov.maxWidth) && ov.maxWidth >= 0.05 && ov.maxWidth <= 1)) {
        problems.push("overlay maxWidth must be a fraction in [0.05,1]");
      }
      if (ov.font !== void 0 && !(ov.font in OVERLAY_FONT_STACKS)) {
        problems.push(`overlay font must be one of ${Object.keys(OVERLAY_FONT_STACKS).join("/")}`);
      }
    }
    return problems;
  }
  function wrapOverlayText(text, maxWidthPx, fontPx, fontFamily, measure) {
    const out = [];
    for (const segment of text.split("\n")) {
      const words = segment.split(" ");
      let line = "";
      for (const word of words) {
        const candidate = line === "" ? word : `${line} ${word}`;
        if (measure(candidate, fontPx, fontFamily) <= maxWidthPx || line === "") {
          line = candidate;
        } else {
          out.push(line);
          line = word;
        }
      }
      out.push(line);
    }
    return out;
  }
  var REF_HEIGHT = 360;
  var OVERLAY_LINE_HEIGHT = 1.2;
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
      // EDL v5: the palette key resolves to a fixed stack; a direct
      // fontFamily (legacy/direct) wins when both are present.
      fontFamily: overlay.fontFamily ?? (overlay.font !== void 0 ? OVERLAY_FONT_STACKS[overlay.font] : void 0) ?? OVERLAY_DEFAULTS.fontFamily
    };
  }
  function overlayBounds(overlay, width, height, us, measure) {
    const lay = overlayLayout(overlay, width, height, us);
    if (lay === null) return null;
    const lines = overlay.maxWidth !== void 0 ? wrapOverlayText(lay.text, overlay.maxWidth * width, lay.fontPx, lay.fontFamily, measure) : overlayLines(lay.text);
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

  // packages/editor/src/peaks.ts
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

  // packages/editor/src/classify.ts
  var MEDIA_CHUNK_AUDIO = 16;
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

  // packages/editor/src/index.ts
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
      for (const [field, value2, lo, hi] of [
        ["gain", seg.gain, 0, 2],
        ["pan", seg.pan, -1, 1]
      ]) {
        if (value2 === void 0) continue;
        if (typeof value2 !== "number" || !Number.isFinite(value2) || value2 < lo || value2 > hi) {
          problems.push(`${field} must be a finite number in [${lo}, ${hi}]`);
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
  function probeSpanUs(chunks) {
    let min = Infinity;
    let max = -Infinity;
    for (const c of chunks ?? []) {
      if (c.type === 255) continue;
      if (c.timestamp < min) min = c.timestamp;
      if (c.timestamp > max) max = c.timestamp;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return 0;
    return Math.max(0, max - min);
  }
  function probeT0Us(chunks) {
    let min = Infinity;
    for (const c of chunks ?? []) {
      if (c.type === 255) continue;
      if (c.timestamp < min) min = c.timestamp;
    }
    return Number.isFinite(min) ? min : 0;
  }
  function chunkIndexAt(chunks, us, t0Us = 0) {
    let hi = chunks.length - 1;
    if (hi >= 0 && chunks[hi].type === 255) hi--;
    let lo = 0;
    let best = 0;
    while (lo <= hi) {
      const mid = lo + hi >> 1;
      if (chunks[mid].timestamp - t0Us <= us) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  // packages/protocol/src/recordings.ts
  var HttpRangeDataSource = class {
    url;
    fetchFn;
    size = null;
    /** Diagnostics from the last init() attempt (HTTP statuses + lengths). */
    lastProbe = {};
    constructor(options) {
      this.url = options.url;
      this.fetchFn = options.fetch ?? ((...args) => fetch(...args));
    }
    /** Sizes the file via HEAD; some servers/proxies reject HEAD (405), so a
     * `bytes=0-0` GET (parsing the Content-Range total) is the fallback.
     * False when the recording is unreachable either way. */
    async init() {
      try {
        const head = await this.fetchFn(this.url, { method: "HEAD" });
        const length = head.headers.get("content-length");
        this.lastProbe = { headStatus: head.status, headLen: length };
        if (head.ok && length !== null) {
          this.size = Number(length);
          return true;
        }
      } catch (e) {
        this.lastProbe = { ...this.lastProbe, headError: String(e) };
      }
      try {
        const probe = await this.fetchFn(this.url, { headers: { range: "bytes=0-0" } });
        const total = /\/(\d+)\s*$/.exec(probe.headers.get("content-range") ?? "")?.[1];
        this.lastProbe = { ...this.lastProbe, probeStatus: probe.status, contentRange: probe.headers.get("content-range") };
        if (probe.ok && total !== void 0) {
          this.size = Number(total);
          return true;
        }
      } catch (e) {
        this.lastProbe = { ...this.lastProbe, probeError: String(e) };
      }
      return false;
    }
    getSize() {
      return this.size;
    }
    isComplete() {
      return this.size !== null;
    }
    /** Bytes are fetched on demand, so anything within the known size is
     * available (the decoder's availability probe guards its index walk). */
    isAvailable(offset, length) {
      return this.size !== null && offset >= 0 && offset + length <= this.size;
    }
    getLoadedSize() {
      return this.size ?? 0;
    }
    /** Reads [offset, offset+length) via one Range GET. */
    async read(offset, length) {
      const response = await this.fetchFn(this.url, {
        headers: { range: `bytes=${offset}-${offset + length - 1}` }
      });
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    }
  };

  // packages/protocol/src/edits.ts
  function parseEditShareLink(input) {
    const text = input.trim();
    if (!text)
      return null;
    let origin = null;
    let path = text;
    if (/^https?:\/\//i.test(text)) {
      try {
        const url = new URL(text);
        origin = url.origin;
        path = url.pathname;
      } catch {
        return null;
      }
    }
    const match = /^\/e\/([0-9A-Za-z]{8})$/.exec(path);
    if (!match)
      return null;
    const share2 = match[1].toUpperCase();
    if (!/^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{8}$/.test(share2))
      return null;
    return { share: share2, origin };
  }
  async function resolveEditShare(options) {
    const fetchFn = options.fetch ?? ((...args) => fetch(...args));
    const baseUrl = options.baseUrl.replace(/\/+$/, "");
    try {
      const response = await fetchFn(
        `${baseUrl}/edits/share/${options.share}?token=${options.token}`
      );
      if (!response.ok)
        return { ok: false, status: response.status };
      const payload = await response.json();
      return {
        ok: true,
        room: String(payload["room"] ?? ""),
        name: String(payload["name"] ?? ""),
        edl: String(payload["edl"] ?? "")
      };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  // tools/editor/state.ts
  var editor = {
    edl: null,
    catalog: [],
    clock: null,
    director: null,
    ctx: null,
    audioCtx: null,
    pump: null,
    selected: null,
    selectedOverlay: null,
    snapEnabled: true,
    history: null,
    tracksInner: null,
    zoomIndex: 0,
    rebuild: () => {
    },
    commit: () => {
    }
  };

  // tools/editor/overlays.ts
  var measureText = (line, fontPx, fontFamily) => {
    const ctx = measureCtx ??= new OffscreenCanvas(0, 0).getContext("2d");
    ctx.font = `${fontPx}px ${fontFamily}`;
    return ctx.measureText(line).width;
  };
  var measureCtx = null;
  function drawOverlays(ctx, width, height, us, overlays = editor.edl?.overlays ?? []) {
    for (const ov of overlays) {
      const lay = overlayLayout(ov, width, height, us);
      if (lay === null) continue;
      const b = overlayBounds(ov, width, height, us, measureText);
      if (b === null) continue;
      drawOne(ctx, lay, b, ov.opacity ?? 1);
    }
  }
  function drawOne(ctx, lay, b, opacity) {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.translate(lay.x, lay.y);
    if (lay.rotation !== 0) ctx.rotate(lay.rotation * Math.PI / 180);
    ctx.font = `${lay.fontPx}px ${lay.fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = lay.color;
    for (const line of b.lines) {
      const x = lay.align === "left" ? 0 : lay.align === "right" ? -line.width : -line.width / 2;
      ctx.textAlign = "left";
      ctx.fillText(line.text, x, line.centerY - b.height / 2);
    }
    ctx.restore();
  }

  // packages/qov/src/qov-types.ts
  var QOV_FLAG_HAS_ALPHA = 1;
  var QOV_VERSION_LOSSY = 3;
  var QOV_MAX_DIMENSION = 16384;
  var QOV_MAX_PIXELS = 8192 * 8192;
  var QOV_COLORSPACE_YUV420 = 16;
  var QOV_COLORSPACE_YUV422 = 17;
  var QOV_COLORSPACE_YUV444 = 18;
  var QOV_COLORSPACE_YUVA420 = 19;
  var QOV_CHUNK_SYNC = 0;
  var QOV_CHUNK_KEYFRAME = 1;
  var QOV_CHUNK_PFRAME = 2;
  var QOV_CHUNK_BFRAME = 3;
  var QOV_CHUNK_AUDIO = 16;
  var QOV_CHUNK_INDEX = 240;
  var QOV_CHUNK_END = 255;
  var QOV_CHUNK_FLAG_MOTION = 2;
  var QOV_CHUNK_FLAG_STRUCTURED = 4;
  var QOV_CHUNK_FLAG_COMPRESSED = 16;
  var QOV_CHUNK_FLAG_DCT_BLOCKS = 32;
  var QOV_CHUNK_FLAG_EXP_GOLOB = 64;
  var QOV_CHUNK_FLAG_REFRESH_BAND = 128;
  var QOV_CHUNK_FLAG_RANGE = 8;
  var QOV_INTRA_REFRESH_BANDS = 12;
  var QOV_OP_DCT_Y = 80;
  var QOV_OP_DCT_UV = 81;
  var QOV_OP_DCT_SKIP = 82;
  var QOV_OP_DCT_ZERO = 83;
  var QOV_OP_SKIP_SIMILAR = 88;
  var QOV_OP_SKIP_SIMILAR_LONG = 89;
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
  function chromaPlaneDims(colorspace, width, height) {
    if (colorspace === QOV_COLORSPACE_YUV444) {
      return { w: width, h: height };
    }
    if (colorspace === QOV_COLORSPACE_YUV422) {
      return { w: Math.ceil(width / 2), h: height };
    }
    return { w: Math.ceil(width / 2), h: Math.ceil(height / 2) };
  }

  // packages/qov/src/lz4.ts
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

  // packages/qov/src/range-coder.ts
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

  // packages/qov/src/color-utils.ts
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

  // packages/qov/src/dct.ts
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

  // packages/qov/src/exp-golomb.ts
  var BitReader = class {
    constructor(readU8) {
      this.readU8 = readU8;
    }
    readU8;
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

  // packages/qov/src/dct-decode.ts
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

  // packages/qov/src/motion.ts
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }
  function chromaMotionParams(colorspace) {
    if (colorspace === QOV_COLORSPACE_YUV420 || colorspace === QOV_COLORSPACE_YUVA420) return { sx: 2, sy: 2, shx: 1, shy: 1 };
    if (colorspace === QOV_COLORSPACE_YUV422) return { sx: 2, sy: 1, shx: 1, shy: 0 };
    return { sx: 1, sy: 1, shx: 0, shy: 0 };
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

  // packages/qov/src/qoa.ts
  var QOA_MAX_CHANNELS = 8;
  var QOA_SLICE_LEN = 20;
  var QOA_SLICES_PER_FRAME = 256;
  var QOA_FRAME_LEN = QOA_SLICES_PER_FRAME * QOA_SLICE_LEN;
  function createLms() {
    return {
      history: new Int16Array(4),
      weights: new Int16Array(4)
    };
  }
  var QoaDecoder = class {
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

  // packages/qov/src/qov-streaming.ts
  var QOVP_HEADER_SIZE = 20;
  var QOV_S_MAX_PACKET = 1200;
  var QOV_S_MAX_FRAGMENT = QOV_S_MAX_PACKET - QOVP_HEADER_SIZE;

  // packages/qov/src/qov-streaming-decoder.ts
  var QovStreamingDecoder = class {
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

  // tools/editor/sources.ts
  var CHUNK_AUDIO = 16;
  var CHUNK_FLAG_OPUS = 1;
  function readSession() {
    const session = localStorage.getItem(`qord.${location.origin}.session`) ?? localStorage.getItem("qord.session");
    if (!session) throw new Error("not signed in \u2014 open qord and sign in first");
    return session;
  }
  async function decodeAudioChunks(chunks) {
    const pieces = [];
    let opus = null;
    const opusOut = [];
    let opusRate = 48e3;
    try {
      for (const { flags, payload } of chunks) {
        if (flags === CHUNK_FLAG_OPUS) {
          if (!opus) {
            opus = new AudioDecoder({
              output: (audio) => {
                const copy = new Float32Array(audio.numberOfFrames);
                audio.copyTo(copy, { planeIndex: 0, format: "f32-planar" });
                opusOut.push(copy);
                opusRate = audio.sampleRate;
                audio.close();
              },
              error: () => {
              }
            });
            opus.configure({ codec: "opus", sampleRate: 48e3, numberOfChannels: 1 });
          }
          opus.decode(new EncodedAudioChunk({
            type: "key",
            timestamp: 0,
            data: payload
          }));
        } else {
          const frame = new QoaDecoder().decodeFrame(payload);
          if (frame) pieces.push({ samples: new Float32Array(frame.samples), rate: frame.header.samplerate });
        }
      }
      if (opus) await opus.flush();
    } finally {
      try {
        opus?.close();
      } catch {
      }
    }
    if (opusOut.length > 0) pieces.push({ samples: concatFloat32(opusOut), rate: opusRate });
    if (pieces.length === 0) return null;
    return { samples: concatFloat32(pieces.map((p) => p.samples)), rate: pieces[0].rate };
  }
  function concatFloat32(parts) {
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Float32Array(total);
    let off = 0;
    for (const part of parts) {
      all.set(part, off);
      off += part.length;
    }
    return all;
  }
  var SourceMedia = class _SourceMedia {
    constructor(decoder, source, url) {
      this.mediaKind = "video";
      this.durationUs = 0;
      /** The first media chunk's absolute timestamp — trim positions are
       * content time and must be rebased by this when seeking/decoding. */
      this.t0Us = 0;
      this.audio = null;
      this.decoder = decoder;
      this.source = source;
      this.url = url;
    }
    static async open(basePath, token) {
      const url = `${basePath}?token=${encodeURIComponent(token)}`;
      const source = new HttpRangeDataSource({ url });
      if (!await source.init()) throw new Error(`source unreachable: ${url}`);
      const decoder = new QovStreamingDecoder(source);
      await decoder.parseHeader();
      await decoder.buildIndex(false);
      const media = new _SourceMedia(decoder, source, url);
      const header = decoder.getHeader();
      const stats = decoder.getFileStats();
      media.t0Us = probeT0Us(stats?.chunks ?? []);
      media.durationUs = probeSpanUs(stats?.chunks ?? []);
      const types = stats ? stats.chunks.map((c) => c.type) : [];
      if (types.length > 0) {
        const kind = classifyMedia(types);
        media.mediaKind = kind;
        if (kind === "video") return media;
        media.audio = await media.readAudioTrack();
        return media;
      }
      if (header && header.audioChannels > 0) {
        media.mediaKind = "audio";
        media.audio = await media.readAudioTrack();
      }
      return media;
    }
    async readBytes(offset, size) {
      const res = await fetch(this.url, {
        headers: { Range: `bytes=${offset}-${offset + size - 1}` }
      });
      if (!res.ok && res.status !== 206) return null;
      return new Uint8Array(await res.arrayBuffer());
    }
    async readAudioTrack() {
      const stats = this.decoder.getFileStats();
      if (!stats || stats.chunks.length === 0) return null;
      const first = stats.chunks[0];
      const last = stats.chunks[stats.chunks.length - 1];
      const bytes = await this.readBytes(first.offset, last.offset + last.size - first.offset);
      if (bytes === null) return null;
      const chunks = [];
      for (const chunk of stats.chunks) {
        const at = chunk.offset - first.offset;
        if (bytes[at] !== CHUNK_AUDIO) continue;
        const length = bytes[at + 2] << 24 | bytes[at + 3] << 16 | bytes[at + 4] << 8 | bytes[at + 5];
        chunks.push({ flags: bytes[at + 1], payload: bytes.subarray(at + 10, at + 10 + length) });
      }
      return decodeAudioChunks(chunks);
    }
  };
  function sameSource(a, b) {
    return a.kind === b.kind && a.kind === "recording" && b.kind === "recording" ? a.id === b.id : a.kind === "clip" && b.kind === "clip" && a.shareId === b.shareId;
  }
  function frameIndexAt(stats, us, t0Us = 0) {
    return chunkIndexAt(stats.chunks, us, t0Us);
  }

  // tools/editor/meters.ts
  var meterCanvas = null;
  function wireMeters() {
    if (meterCanvas) return;
    const pos = document.getElementById("pos");
    if (!pos) return;
    const canvas = document.createElement("canvas");
    canvas.id = "level-meters";
    canvas.width = 60;
    canvas.height = 18;
    canvas.style.cssText = "vertical-align:middle;margin-left:8px;";
    pos.after(canvas);
    meterCanvas = canvas;
  }
  function drawMeters(us, state = editor) {
    const canvas = meterCanvas;
    const edl = state.edl;
    if (!canvas || !edl) return;
    const ctx = canvas.getContext("2d");
    const laneCount = Math.max(1, edl.lanes.audio);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let lane = 0; lane < laneCount; lane++) {
      let rms = 0;
      for (const seg of segmentsActiveAt(edl, us)) {
        if (seg.lane.kind !== "audio" || seg.lane.index !== lane) continue;
        const entry = state.catalog.find((c) => sameSource(c.source, seg.source));
        const track = entry?.media.audio;
        if (!track) continue;
        const usInSeg = us - seg.startUs + seg.fromUs;
        const center = Math.floor(usInSeg / 1e6 * track.rate);
        const win = Math.floor(track.rate * 0.05);
        const env = rmsWindow(track.samples, center - win / 2, center + win / 2);
        const rel = us - seg.startUs;
        const span = seg.toUs - seg.fromUs;
        let gain = seg.gain ?? 1;
        if (seg.fadeInUs) gain *= Math.min(1, Math.max(0, rel / seg.fadeInUs));
        if (seg.fadeOutUs) gain *= Math.min(1, Math.max(0, (span - rel) / seg.fadeOutUs));
        rms = Math.max(rms, env * gain);
      }
      const y = lane * (canvas.height / laneCount);
      const barH = canvas.height / laneCount - 2;
      ctx.fillStyle = "#22252b";
      ctx.fillRect(0, y + 1, canvas.width, barH);
      const w = Math.min(1, rms * 2.5) * canvas.width;
      ctx.fillStyle = w > canvas.width * 0.85 ? "#e05555" : "#4da3ff";
      ctx.fillRect(0, y + 1, w, barH);
    }
  }

  // tools/editor/players.ts
  var SegmentVideoPlayer = class {
    constructor(segment, media) {
      this.decoding = false;
      this.latest = null;
      this.segment = segment;
      this.media = media;
      const header = media.decoder.getHeader();
      const w = header?.width ?? 160;
      const h = header?.height ?? 120;
      this.offscreen = new OffscreenCanvas(w, h);
      this.octx = this.offscreen.getContext("2d");
    }
    seek(us) {
      void this.decodeTo(us);
    }
    async decodeTo(us) {
      if (this.decoding) return;
      this.decoding = true;
      try {
        const stats = this.media.decoder.getFileStats();
        const target = stats ? frameIndexAt(stats, us, this.media.t0Us) : 0;
        const frame = await this.media.decoder.decodeFrame(target);
        if (frame) {
          const w = this.offscreen.width;
          const h = this.offscreen.height;
          this.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), w, h), 0, 0);
          this.latest = this.octx.getImageData(0, 0, w, h);
        }
      } finally {
        this.decoding = false;
      }
    }
    paint(ctx, rect, alpha = 1) {
      if (!this.latest) return;
      ctx.globalAlpha = alpha;
      ctx.drawImage(
        this.offscreen,
        rect.x,
        rect.y,
        rect.width,
        rect.height
      );
      ctx.globalAlpha = 1;
    }
    dispose() {
    }
  };
  var SegmentAudioPlayer = class {
    constructor(segment, track, ctx, destination) {
      this.source = null;
      this.envelope = null;
      this.startedAtCtxTime = null;
      this.segment = segment;
      this.track = track;
      this.ctx = ctx;
      this.chainGain = ctx.createGain();
      this.chainGain.gain.value = segment.gain ?? 1;
      this.panner = ctx.createStereoPanner();
      this.panner.pan.value = segment.pan ?? 0;
      this.chainGain.connect(this.panner);
      this.panner.connect(destination);
    }
    /** The live chain params (debug hooks / audio-chain assertions). */
    get chain() {
      return { gain: this.chainGain.gain.value, pan: this.panner.pan.value };
    }
    /** The trimmed PCM slice for this segment (samples are contiguous from 0). */
    slice() {
      const rate = this.track.rate;
      const from = Math.floor(this.segment.fromUs / 1e6 * rate);
      const to = Math.min(Math.floor(this.segment.toUs / 1e6 * rate), this.track.samples.length);
      const buffer = this.ctx.createBuffer(1, Math.max(1, to - from), rate);
      buffer.copyToChannel(this.track.samples.subarray(from, to), 0);
      return { buffer, trimFromUs: from };
    }
    seek(us) {
      this.stopSource();
      const { buffer, trimFromUs } = this.slice();
      const offsetSec = Math.max(0, (us - this.segment.fromUs) / 1e6);
      if (offsetSec * this.track.rate >= buffer.length) return;
      const seg = this.segment;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      const gain = this.ctx.createGain();
      const t0 = this.ctx.currentTime + 0.03;
      const endSec = buffer.duration;
      const at = (us2) => t0 + us2 / 1e6;
      const g = gain.gain;
      const fadeIn = seg.fadeInUs ?? 0;
      const fadeOut = seg.fadeOutUs ?? 0;
      const xfade = seg.transition?.kind === "crossfade" ? seg.transition.us : 0;
      let startLevel = 1;
      if (fadeIn > 0 || xfade > 0) startLevel = 0;
      g.setValueAtTime(startLevel, t0);
      if (fadeIn > 0) g.linearRampToValueAtTime(1, at(fadeIn));
      if (xfade > 0) g.linearRampToValueAtTime(1, at(xfade));
      if (fadeOut > 0) {
        g.setValueAtTime(1, Math.max(t0, at(endSec * 1e6 - fadeOut)));
        g.linearRampToValueAtTime(0, at(endSec * 1e6));
      }
      source.connect(gain);
      gain.connect(this.chainGain);
      source.start(t0, offsetSec);
      this.source = source;
      this.envelope = gain;
      this.startedAtCtxTime = t0;
    }
    paint() {
    }
    stopSource() {
      if (this.source) {
        try {
          this.source.stop();
        } catch {
        }
        this.source.disconnect();
        this.source = null;
      }
      if (this.envelope) {
        this.envelope.disconnect();
        this.envelope = null;
      }
    }
    dispose() {
      this.stopSource();
      this.chainGain.disconnect();
      this.panner.disconnect();
    }
  };

  // tools/editor/edit-share.ts
  var $ = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  var share = {
    edl: null,
    catalog: [],
    clock: null,
    director: null,
    ctx: null,
    audioCtx: null,
    pump: null,
    resolved: "pending"
  };
  function status(text) {
    $("status").textContent = text;
  }
  function fail(kind, detail) {
    share.resolved = kind;
    const box = $("gate");
    box.className = `gate ${kind}`;
    box.textContent = detail;
    box.hidden = false;
    $("transport").style.display = "none";
  }
  async function main() {
    const parsed = parseEditShareLink(window.location.pathname);
    if (!parsed) return fail("gone", "this link is not a qord edit share");
    let token;
    try {
      token = readSession();
    } catch {
      return fail("anonymous", "sign in to qord (open the app, sign in, then reopen this link) \u2014 membership is the gate");
    }
    const resolved = await resolveEditShare({ baseUrl: "", share: parsed.share, token });
    if (!resolved.ok) {
      if (resolved.status === 404) return fail("gone", "this edit doesn't exist (or was deleted)");
      if (resolved.status === 403) return fail("forbidden", "you're not a member of this edit's room \u2014 ask for an invite");
      return fail("gone", `share resolve failed: HTTP ${resolved.status}`);
    }
    share.resolved = "ok";
    const edl = JSON.parse(resolved.edl);
    share.edl = edl;
    $("edit-title").textContent = `${resolved.name} \xB7 ${resolved.room}`;
    const refs = /* @__PURE__ */ new Map();
    for (const seg of edl.segments) {
      const key = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.kind === "clip" ? seg.source.shareId : ""}`;
      if (!refs.has(key)) refs.set(key, seg.source);
    }
    status("probing sources\u2026");
    for (const [key, source] of refs) {
      const path = source.kind === "recording" ? `/recordings/${source.id}` : `/clips/${source.kind === "clip" ? source.shareId : ""}/bytes`;
      try {
        const media = await SourceMedia.open(path, token);
        share.catalog.push({
          source,
          label: key,
          media,
          mediaKind: media.mediaKind,
          durationUs: media.durationUs
        });
      } catch {
        status(`skipped ${key} (unreachable or not a member of its room)`);
      }
    }
    const durations = {};
    for (const entry of share.catalog) {
      durations[entry.source.kind === "recording" ? `recording:${entry.source.id}` : `clip:${entry.source.kind === "clip" ? entry.source.shareId : ""}`] = entry.durationUs;
    }
    for (const seg of edl.segments) {
      const key = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.kind === "clip" ? seg.source.shareId : ""}`;
      const duration = durations[key];
      if (duration !== void 0 && seg.toUs > duration) seg.toUs = Math.max(1, duration);
    }
    const problems = validateEdl(edl, durations);
    if (problems.length > 0) status(`EDL warnings: ${problems.join("; ")}`);
    share.audioCtx = new AudioContext({ sampleRate: 48e3 });
    const audioBus = share.audioCtx.createGain();
    audioBus.connect(share.audioCtx.destination);
    share.ctx = $("stage").getContext("2d");
    share.director = new EditPlaybackDirector(edl, (segment) => {
      const catalogSource = share.catalog.find((c) => sameSource(c.source, segment.source));
      if (!catalogSource) return null;
      if (segment.lane.kind === "audio") {
        if (!catalogSource.media.audio) return null;
        return new SegmentAudioPlayer(segment, catalogSource.media.audio, share.audioCtx, audioBus);
      }
      return new SegmentVideoPlayer(segment, catalogSource.media);
    });
    share.clock = new EditPlaybackClock(edl);
    wireMeters();
    wireTransport();
    startLoop();
    status(share.catalog.length === 0 ? "no sources could be loaded" : "ready \u2014 press play");
  }
  function startLoop() {
    const frame = () => {
      if (!share.clock || !share.director || !share.ctx || !share.edl) return;
      const us = share.clock.tick(performance.now());
      share.ctx.fillStyle = "#000";
      share.ctx.fillRect(0, 0, share.ctx.canvas.width, share.ctx.canvas.height);
      const rects = paintRects(share.edl, 640, 360);
      for (const player of share.director.tick(us)) {
        const laneIndex = player.segment.lane.kind === "video" ? player.segment.lane.index : -1;
        if (laneIndex >= 0 && rects[laneIndex]) {
          player.paint(share.ctx, rects[laneIndex], fadeAlpha(player.segment, us) * crossfadeAlpha(player.segment, us));
        }
      }
      drawOverlays(share.ctx, share.ctx.canvas.width, share.ctx.canvas.height, us, share.edl.overlays ?? []);
      drawMeters(us, { edl: share.edl, catalog: share.catalog });
      $("pos").textContent = `${(us / 1e6).toFixed(1)} / ${(share.clock.duration / 1e6).toFixed(1)} s`;
      const bar = $("bar-fill");
      if (bar) bar.style.width = `${us / Math.max(1, share.clock.duration) * 100}%`;
    };
    share.pump = setInterval(frame, 33);
  }
  function wireTransport() {
    const audio = share.audioCtx;
    $("btn-play").onclick = () => {
      if (!share.clock) return;
      if (share.clock.playing) {
        share.clock.pause();
        $("btn-play").textContent = "play";
      } else {
        void audio?.resume();
        share.clock.play();
        $("btn-play").textContent = "pause";
      }
    };
    $("btn-stop").onclick = () => {
      share.clock?.pause();
      share.clock?.seek(share.clock.position);
      $("btn-play").textContent = "play";
    };
    const bar = $("seekbar");
    bar.onpointerdown = (ev) => {
      if (!share.clock) return;
      const rect = bar.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      share.clock.seek(Math.round(frac * share.clock.duration));
    };
    window.addEventListener("keydown", (ev) => {
      if (!share.clock) return;
      if (ev.key === " ") {
        ev.preventDefault();
        $("btn-play").click();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        share.clock.seek(Math.max(0, share.clock.position - 33e3));
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        share.clock.seek(Math.min(share.clock.duration, share.clock.position + 33e3));
      }
    });
  }
  window.__qordEditShare = {
    get edl() {
      return share.edl;
    },
    get clock() {
      return share.clock;
    },
    get catalog() {
      return share.catalog;
    },
    get director() {
      return share.director;
    },
    get resolved() {
      return share.resolved;
    }
  };
  main().catch((e) => {
    const box = document.createElement("div");
    box.className = "error";
    box.textContent = `share replay failed: ${e instanceof Error ? e.message : String(e)}`;
    document.body.appendChild(box);
  });
})();
