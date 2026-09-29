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

// editor_handles.ts
var import_node_child_process = require("node:child_process");
var crypto = __toESM(require("node:crypto"), 1);
var fs = __toESM(require("node:fs"), 1);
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

// editor_handles.ts
var WS_URL = process.env.QORD_WS ?? "ws://127.0.0.1:8099/ws";
var HTTP_BASE = WS_URL.replace("ws://", "http://").replace("/ws", "");
var BOOT_TOKEN = process.argv[2] ?? "";
var DEBUG_PORT = 9334;
var SHOT_DIR = "/tmp/editor-handles";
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
  evaluate(expression, timeoutMs = 12e3) {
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
  /** Page.captureScreenshot → PNG bytes (written to SHOT_DIR by the caller). */
  screenshot() {
    return this.send("Page.captureScreenshot", { format: "png" }, 12e3).then((res) => {
      const { data } = res;
      if (!data) throw new Error("no screenshot data");
      return Buffer.from(data, "base64");
    });
  }
  send(method, params, timeoutMs = 12e3) {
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
async function shot(ws, name) {
  fs.writeFileSync(`${SHOT_DIR}/${name}.png`, await ws.screenshot());
}
function launchChrome() {
  return (0, import_node_child_process.spawn)(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=/tmp/qord-editor-handles-${process.pid}`,
    "--no-first-run",
    "--window-size=1400,900",
    `${HTTP_BASE}/`
  ], { stdio: "ignore" });
}
var PAGE_HELPERS = `
window.__eh = {
  stageRect() {
    const c = document.getElementById('stage');
    const r = c.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, cw: c.width, ch: c.height };
  },
  // css coords for a canvas-px point
  toCss(px, py) {
    const r = this.stageRect();
    return { x: r.left + (px / r.cw) * r.width, y: r.top + (py / r.ch) * r.height };
  },
  pointer(type, px, py) {
    const c = document.getElementById('stage');
    const p = this.toCss(px, py);
    c.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, isPrimary: true,
      clientX: p.x, clientY: p.y, button: 0, buttons: 1,
    }));
  },
  drag(fromPx, fromPy, toPx, toPy) {
    this.pointer('pointerdown', fromPx, fromPy);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      this.pointer('pointermove', fromPx + ((toPx - fromPx) * i) / steps, fromPy + ((toPy - fromPy) * i) / steps);
    }
    this.pointer('pointerup', toPx, toPy);
  },
  key(key) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  },
  // Text width via the same measurement the app uses.
  textWidth(line, fontPx) {
    const ctx = new OffscreenCanvas(0, 0).getContext('2d');
    ctx.font = fontPx + 'px sans-serif';
    return ctx.measureText(line).width;
  },
  anchor() {
    const ov = window.__qordEditor.edl.overlays[0];
    return { x: (ov.x ?? 0.5) * this.stageRect().cw, y: (ov.y ?? 0.9) * this.stageRect().ch };
  },
};
true;
`;
async function main() {
  console.log("Editor handles gate: real Chrome drives overlay select/drag/rotate/size");
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const auth = new AuthFlow(memoryStore, webSocketFactory, WS_URL);
  const owner = await auth.claim(BOOT_TOKEN, "opa", "general");
  check(owner.session.startsWith("ses_"), "bootstrap claim returns an owner session");
  const editRes = await fetch(
    `${HTTP_BASE}/edits?token=${owner.session}&room=general&title=handles%20gate`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lanes: { video: 1, audio: 1 }, segments: [], overlays: [] })
    }
  );
  check(editRes.status === 201, `edit created (HTTP ${editRes.status})`);
  const editId = (await editRes.json()).id ?? 0;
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
    await ws.send("Page.enable");
    {
      const committed = Date.now() + 2e4;
      for (; ; ) {
        const state = await ws.evaluate(
          `(function(){ try { localStorage.setItem('__qord_probe', '1'); return 'ok'; } catch (e) { return document.readyState; } })()`
        ).catch(() => "evaluate-throw");
        if (state === "ok") break;
        if (Date.now() > committed) throw new Error("page never committed a loadable document (localStorage stayed unavailable)");
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await ws.evaluate(PAGE_HELPERS);
    await ws.evaluate(`localStorage.setItem('qord.session', ${JSON.stringify(owner.session)}); true`);
    await ws.evaluate(`location.href = '/edit/${editId}'`);
    await pollPage(
      ws,
      `window.__qordEditor && window.__qordEditor.edl`,
      "editor page booted",
      2e4
    ).catch(async (e) => {
      const state = await ws.evaluate(`JSON.stringify({
          status: document.getElementById('status')?.textContent ?? null,
          error: document.querySelector('.error')?.textContent ?? null,
        })`).catch(() => "(probe failed)");
      throw new Error(`${e instanceof Error ? e.message : e}; page: ${state}`);
    });
    await ws.evaluate(PAGE_HELPERS);
    await ws.evaluate(`document.getElementById('btn-overlay').click(); true`);
    await ws.evaluate(`[...document.querySelectorAll('#overlay-panel button')].find(b => b.textContent === '+ add').click(); true`);
    check(await ws.evaluate(`window.__qordEditor.edl.overlays.length === 1`) === true, "panel + add created an overlay");
    await shot(ws, "1-added");
    const anchor = JSON.parse(await ws.evaluate(`JSON.stringify(window.__eh.anchor())`));
    await ws.evaluate(`window.__eh.pointer('pointerdown', ${anchor.x}, ${anchor.y}); window.__eh.pointer('pointerup', ${anchor.x}, ${anchor.y}); true`);
    const selected = await ws.evaluate(`window.__qordEditor.selectedOverlay !== null`);
    check(selected === true, "click on the overlay selects it");
    const rowSelected = await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row.selected') !== null`);
    if (!rowSelected) {
      const diag = await ws.evaluate(`JSON.stringify({
        rows: document.querySelectorAll('#overlay-panel .overlay-row').length,
        indexes: [...document.querySelectorAll('#overlay-panel .overlay-row')].map(r => r.dataset.overlayIndex),
        sel: window.__qordEditor.selectedOverlay === null ? null : 'set',
      })`);
      console.log(`    diag: ${diag}`);
    }
    check(rowSelected === true, "panel row highlights in sync");
    await shot(ws, "2-selected");
    await ws.evaluate(`window.__eh.drag(${anchor.x}, ${anchor.y}, ${anchor.x - 80}, ${anchor.y - 90}); true`);
    {
      const pos = JSON.parse(await ws.evaluate(`JSON.stringify({ x: window.__qordEditor.edl.overlays[0].x, y: window.__qordEditor.edl.overlays[0].y })`));
      check(
        pos.x !== void 0 && Math.abs(pos.x - 0.5 + 80 / 640) < 0.02 && Math.abs(pos.y - 0.9 + 90 / 360) < 0.02,
        `drag moves x/y (${JSON.stringify(pos)})`
      );
    }
    await shot(ws, "3-dragged");
    await ws.evaluate(`(() => {
      const ta = document.querySelector('#overlay-panel .overlay-row textarea');
      ta.value = 'AAAA\\nBBBB';
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    check(
      await ws.evaluate(`window.__qordEditor.edl.overlays[0].text === 'AAAA\\nBBBB'`) === true,
      "textarea persists the newline into ov.text"
    );
    await ws.evaluate(`window.__eh.key('Escape'); true`);
    await new Promise((r) => setTimeout(r, 120));
    const bands = JSON.parse(await ws.evaluate(`(() => {
      const c = document.getElementById('stage');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const rows = [];
      for (let y = 0; y < c.height; y++) {
        let bright = 0;
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) bright++;
        }
        rows.push(bright >= 3);
      }
      // count distinct bands of bright rows separated by dark gaps
      let bands = 0, inBand = false;
      for (const b of rows) {
        if (b && !inBand) { bands++; inBand = true; }
        else if (!b) inBand = false;
      }
      return JSON.stringify({ bands });
    })()`));
    check(bands.bands === 2, `two-line overlay renders two text bands (${bands.bands})`);
    await shot(ws, "3b-multiline");
    await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row').click(); true`);
    {
      const hpts = JSON.parse(await ws.evaluate(`JSON.stringify(window.__qordEditor.overlayHandles())`));
      const a = JSON.parse(await ws.evaluate(`JSON.stringify(window.__eh.anchor())`));
      const hx = hpts.rotate.x;
      const hy = hpts.rotate.y;
      const r = Math.hypot(hx - a.x, hy - a.y);
      const tx = a.x + r * Math.cos(Math.PI / 4);
      const ty = a.y + r * Math.sin(Math.PI / 4);
      await ws.evaluate(`window.__eh.drag(${hx}, ${hy}, ${tx}, ${ty}); true`);
      const rot = await ws.evaluate(`window.__qordEditor.edl.overlays[0].rotation ?? 0`);
      if (Math.abs(rot - 45) >= 8) {
        const diag = await ws.evaluate(`JSON.stringify({
          handles: window.__qordEditor.overlayHandles(),
          sel: window.__qordEditor.selectedOverlay !== null,
          x: window.__qordEditor.edl.overlays[0].x, y: window.__qordEditor.edl.overlays[0].y,
          pos: window.__qordEditor.clock.position,
        })`);
        console.log(`    rotate diag: ${diag} (grab at ${hx.toFixed(1)},${hy.toFixed(1)} \u2192 ${tx.toFixed(1)},${ty.toFixed(1)})`);
      }
      check(Math.abs(rot - 45) < 8, `rotation handle sets degrees (got ${rot.toFixed(1)})`);
    }
    await shot(ws, "4-rotated");
    {
      const before = await ws.evaluate(`window.__qordEditor.edl.overlays[0].fontSize ?? 24`);
      const h = JSON.parse(await ws.evaluate(`JSON.stringify(window.__qordEditor.overlayHandles().size)`));
      const a = JSON.parse(await ws.evaluate(`JSON.stringify(window.__eh.anchor())`));
      const dx = h.x - a.x;
      const dy = h.y - a.y;
      await ws.evaluate(`window.__eh.drag(${h.x}, ${h.y}, ${a.x + dx * 2}, ${a.y + dy * 2}); true`);
      const after = await ws.evaluate(`window.__qordEditor.edl.overlays[0].fontSize ?? 24`);
      check(after > before * 1.5, `size handle grows the font (${before} \u2192 ${after})`);
    }
    await shot(ws, "5-sized");
    await ws.evaluate(`window.__eh.key('Escape'); true`);
    check(await ws.evaluate(`window.__qordEditor.selectedOverlay === null`) === true, "Escape deselects");
    await ws.evaluate(`window.__eh.key('Delete'); true`);
    check(
      await ws.evaluate(`window.__qordEditor.edl.overlays.length === 1`) === true,
      "Delete with no selection removes nothing"
    );
    await ws.evaluate(`document.querySelector('#overlay-panel .overlay-row').click(); true`);
    await ws.evaluate(`window.__eh.key('Delete'); true`);
    check(
      await ws.evaluate(`window.__qordEditor.edl.overlays.length === 0`) === true,
      "Delete removes the selected overlay"
    );
    await shot(ws, "6-removed");
    await ws.evaluate(`(() => {
      const edl = window.__qordEditor.edl;
      edl.segments.push({
        lane: { kind: 'video', index: 0 }, source: { kind: 'recording', id: 1 },
        fromUs: 0, toUs: 3_000_000, startUs: 0,
      });
      return true;
    })()`);
    await ws.evaluate(`window.__qordEditor.rebuild(true); true`);
    await new Promise((r) => setTimeout(r, 300));
    const blockStyled = JSON.parse(await ws.evaluate(`(() => {
      const block = document.querySelector('.lane .block');
      if (!block) return JSON.stringify({ found: false });
      const cs = getComputedStyle(block);
      const grad = getComputedStyle(block, '::before');
      return JSON.stringify({
        found: true,
        radius: cs.borderRadius,
        border: cs.borderTopWidth,
        gradient: grad.backgroundImage.includes('gradient'),
      });
    })()`));
    if (!blockStyled.found) {
      const diag = await ws.evaluate(`JSON.stringify({
        blocks: document.querySelectorAll('.block').length,
        lanes: document.querySelectorAll('.lane').length,
        segs: window.__qordEditor.edl.segments.length,
        lanesEdl: window.__qordEditor.edl.lanes,
        err: document.querySelector('.error')?.textContent ?? null,
      })`);
      console.log(`    filmstrip diag: ${diag}`);
    }
    check(blockStyled.found === true, "segment block rendered");
    check(
      blockStyled.found && blockStyled.radius !== "0px" && blockStyled.border !== "0px" && blockStyled.gradient === true,
      `block styling: radius ${blockStyled.radius}, border ${blockStyled.border}, gradient ${blockStyled.gradient}`
    );
    await shot(ws, "7-filmstrip");
    ws.close();
  } finally {
    chrome.kill();
  }
  console.log(failures === 0 ? "EDITOR HANDLES GATE GREEN" : `${failures} FAILURES`);
  return failures;
}
void main().then(
  (code) => process.exit(code),
  (e) => {
    console.error("editor handles gate failed:", e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
);
