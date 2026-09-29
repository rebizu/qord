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

// federation.ts
var import_node_child_process = require("node:child_process");
var fs = __toESM(require("node:fs"), 1);
var os = __toESM(require("node:os"), 1);
var path = __toESM(require("node:path"), 1);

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
      return { kind: "msg", from, tsMs, text, user, id, deleted };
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

// ../../packages/protocol/src/connection.ts
var SfuConnection = class _SfuConnection {
  socket = null;
  options;
  pendingLines = [];
  lineWaiters = [];
  relocating = false;
  /** Direct replies only — handshake waits never match room broadcasts. */
  static REPLY_KINDS = /* @__PURE__ */ new Set(["ok", "err", "ident", "claimed"]);
  events = new SfuEvent();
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
    const opened = new Promise((resolve2, reject) => {
      socket.onopen = () => resolve2();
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
      void this.relocate(ev.node);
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
    return new Promise((resolve2, reject) => {
      const timer = setTimeout(() => {
        const index = this.lineWaiters.findIndex((w) => w.resolve === resolve2);
        if (index >= 0) this.lineWaiters.splice(index, 1);
        reject(new Error("timed out waiting for server reply"));
      }, timeoutMs);
      this.lineWaiters.push({ resolve: resolve2, reject, timer });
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
  const path2 = url.pathname.replace(/\/+$/, "");
  if (!path2.endsWith("/ws")) url.pathname = `${path2}/ws`;
  return url.toString();
}
var SfuEvent = class {
  handlers = /* @__PURE__ */ new Set();
  add(handler) {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }
  remove(handler) {
    this.handlers.delete(handler);
  }
  emit(value) {
    for (const handler of [...this.handlers]) handler(value);
  }
};

// ../../packages/protocol/src/auth.ts
var AuthError = class extends Error {
};
var SessionKeys = {
  session: "qord.session",
  name: "qord.name"
};
var webSocketFactory = (url) => new Promise((resolve2, reject) => {
  const ws = new WebSocket(url);
  ws.onopen = () => resolve2({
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
      const identity = await new Promise((resolve2, reject) => {
        const timer = setTimeout(() => reject(new AuthError("timed out waiting for CLAIMED")), timeoutMs);
        socket.onLine((line) => {
          const ev = parseServerLine(line);
          if (ev.kind === "claimed") {
            clearTimeout(timer);
            resolve2({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role, session: ev.session });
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
          revoked = await new Promise((resolve2, reject) => {
            const timer = setTimeout(() => reject(new AuthError("timed out")), 5e3);
            socket.onLine((line) => {
              const ev = parseServerLine(line);
              if (ev.kind === "ok") {
                clearTimeout(timer);
                resolve2(true);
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

// ../../packages/protocol/src/federation.ts
var BARE_TOKEN = /^(?:inv|tok)_[A-Za-z0-9_-]+$/;
var APP_JOIN = /^qord:\/\/join\/([A-Za-z0-9_-]+)$/;
var WEB_JOIN_PATH = /^\/join\/([A-Za-z0-9_-]+)$/;
function parseJoinLink(input) {
  const text = input.trim();
  if (BARE_TOKEN.test(text)) return { origin: null, token: text };
  if (APP_JOIN.test(text)) return { origin: null, token: APP_JOIN.exec(text)[1] };
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const path2 = WEB_JOIN_PATH.exec(url.pathname);
  if (path2 === null) return null;
  return { origin: url.origin, token: path2[1] };
}
var SERVERS_KEY = "qord.servers";
var ACTIVE_ORIGIN_KEY = "qord.activeOrigin";
var ServerList = class {
  constructor(store) {
    this.store = store;
  }
  list() {
    const raw = this.store.get(SERVERS_KEY);
    if (raw === null) return [];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const entries = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const { origin, name, icon, session } = item;
      if (typeof origin !== "string" || typeof name !== "string") continue;
      const entry = { origin, name, session: typeof session === "string" ? session : null };
      if (typeof icon === "string" && icon.length > 0) entry.icon = icon;
      entries.push(entry);
    }
    return entries;
  }
  get(origin) {
    return this.list().find((entry) => entry.origin === origin) ?? null;
  }
  /** Inserts or replaces by origin. `session: undefined` keeps the stored
   * session; an explicit null clears it. */
  upsert(entry) {
    const previous = this.get(entry.origin);
    const servers = this.list().filter((existing) => existing.origin !== entry.origin);
    const merged = {
      origin: entry.origin,
      name: entry.name,
      session: entry.session !== void 0 ? entry.session : previous?.session ?? null
    };
    if (entry.icon !== void 0) merged.icon = entry.icon;
    else if (previous?.icon !== void 0) merged.icon = previous.icon;
    servers.push(merged);
    this.save(servers);
  }
  remove(origin) {
    this.save(this.list().filter((entry) => entry.origin !== origin));
  }
  /** Stores a session under its issuing origin (the scoping invariant). */
  setSession(origin, session) {
    const servers = this.list();
    const entry = servers.find((candidate) => candidate.origin === origin);
    if (!entry) return;
    entry.session = session;
    this.save(servers);
  }
  getSession(origin) {
    return this.get(origin)?.session ?? null;
  }
  /** The deployment this client is currently connected to (v1 shows one
   * live connection at a time). */
  activeOrigin() {
    return this.store.get(ACTIVE_ORIGIN_KEY);
  }
  setActiveOrigin(origin) {
    if (origin === null) this.store.remove(ACTIVE_ORIGIN_KEY);
    else this.store.set(ACTIVE_ORIGIN_KEY, origin);
  }
  save(servers) {
    this.store.set(SERVERS_KEY, JSON.stringify(servers));
  }
};
function scopedStore(store, origin) {
  return {
    get: (key) => store.get(scopeKey(origin, key)),
    set: (key, value) => store.set(scopeKey(origin, key), value),
    remove: (key) => store.remove(scopeKey(origin, key))
  };
}
function scopeKey(origin, key) {
  return key.startsWith("qord.") ? `qord.${origin}.${key.slice("qord.".length)}` : key;
}

// federation.ts
var REPO = path.resolve(__dirname, "..", "..");
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function memoryStore() {
  const map = /* @__PURE__ */ new Map();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}
function startSfu(dir, name) {
  return new Promise((resolve2, reject) => {
    const child = (0, import_node_child_process.spawn)(
      "dotnet",
      ["run", "--project", path.join(REPO, "server", "Qord.Sfu"), "--no-build"],
      {
        env: {
          ...process.env,
          QORD_DB: path.join(dir, `${name}.db`),
          QORD_RECORDINGS: path.join(dir, `${name}-recordings`),
          QORD_CLIPS: path.join(dir, `${name}-clips`),
          QORD_URLS: "http://127.0.0.1:0",
          Server__Name: name === "a" ? "Alpha Hub" : "Beta Hub"
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    let out = "";
    const timer = setTimeout(() => reject(new Error(`${name}: server did not start (30s)`)), 3e4);
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      const wsMatch = /ws url  : http:\/\/127\.0\.0\.1:(\d+)ws/.exec(out);
      const bootMatch = /bootstrap: (\S+)/.exec(out);
      if (wsMatch && bootMatch) {
        clearTimeout(timer);
        resolve2({ proc: child, base: `http://127.0.0.1:${wsMatch[1]}`, boot: bootMatch[1] });
      }
    });
    child.stderr.on("data", (chunk) => {
      out += String(chunk);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code !== null && code !== 0) reject(new Error(`${name}: exited ${code}
${out.slice(-800)}`));
    });
  });
}
function stopSfu(instance) {
  instance.proc.kill("SIGTERM");
}
async function mintInvite(base, boot) {
  const store = memoryStore();
  const auth = new AuthFlow(store, webSocketFactory, `ws://${new URL(base).host}/ws`);
  await auth.claim(boot, "owner", "general");
  const conn = new SfuConnection({
    url: `ws://${new URL(base).host}/ws`,
    room: "general",
    name: "owner",
    token: store.map.get("qord.session")
  });
  await conn.connect();
  const invite = await new Promise((resolve2, reject) => {
    const timer = setTimeout(() => reject(new Error("invite mint timed out")), 5e3);
    conn.events.add((ev) => {
      if (ev.kind === "invite") {
        clearTimeout(timer);
        resolve2(ev.token);
      }
    });
    conn.send(Verbs.inviteMint("general", 5));
  });
  conn.close();
  return invite;
}
async function main() {
  console.log("federation two-server live gate");
  console.log("  building the SFU\u2026");
  const build = (0, import_node_child_process.spawnSync)("dotnet", ["build", path.join(REPO, "server", "Qord.Sfu"), "-v", "q", "--nologo"], {
    stdio: "inherit"
  });
  if (build.status !== 0) {
    console.log("FAIL  sfu build");
    return 1;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qord-fed-gate-"));
  let a = null;
  let b = null;
  try {
    a = await startSfu(dir, "a");
    b = await startSfu(dir, "b");
    console.log(`  a: ${a.base}  b: ${b.base}`);
    const manifestA = await (await fetch(`${a.base}/.well-known/qord.json`)).json();
    check(manifestA.server === "qord" && manifestA.name === "Alpha Hub", "A advertises its manifest name");
    const manifestB = await (await fetch(`${b.base}/.well-known/qord.json`)).json();
    check(manifestB.name === "Beta Hub", "B advertises its manifest name");
    const storeA = memoryStore();
    const authA = new AuthFlow(scopedStore(storeA, a.base), webSocketFactory, `ws://${new URL(a.base).host}/ws`);
    const identityA = await authA.claim(a.boot, "rene", "general");
    check(identityA.name === "rene", "claimed on A as rene");
    const inviteB = await mintInvite(b.base, b.boot);
    check(inviteB.startsWith("inv_"), "owner minted an invite on B");
    const joinUrl = `${b.base}/join/${inviteB}`;
    const link = parseJoinLink(joinUrl);
    check(link !== null && link.origin === b.base && link.token === inviteB, "join URL parses to origin B + token");
    const joinPage = await fetch(joinUrl);
    const page = await joinPage.text();
    check(
      joinPage.status === 200 && page.includes(inviteB) && page.includes("Beta Hub"),
      "/join page renders the token and the server identity, no auth"
    );
    const storeB = memoryStore();
    const authB = new AuthFlow(scopedStore(storeB, b.base), webSocketFactory, `ws://${new URL(b.base).host}/ws`);
    const identityB = await authB.claim(link.token, identityA.name, "general");
    check(identityB.name === identityA.name, "foreign claim on B lands with the prefilled name");
    const servers = new ServerList(storeB);
    servers.upsert({ origin: b.base, name: manifestB.name, icon: manifestB.icon });
    servers.setSession(b.base, identityB.session);
    servers.setActiveOrigin(b.base);
    const scopedB = scopedStore(storeB, b.base);
    check(scopedB.get("qord.session") === identityB.session, "B session stored under B origin only");
    check(scopedStore(storeB, a.base).get("qord.session") === null, "A origin sees nothing of B");
    check(servers.get(b.base)?.name === "Beta Hub", "server entry carries the manifest identity");
    const cross = async (base, token) => {
      const conn = new SfuConnection({
        url: `ws://${new URL(base).host}/ws`,
        room: "general",
        name: "probe",
        token
      });
      try {
        await conn.connect();
        return false;
      } catch (e) {
        return String(e).includes("AUTH refused");
      } finally {
        try {
          conn.close();
        } catch {
        }
      }
    };
    check(await cross(b.base, identityA.session), "A session refused on B");
    check(await cross(a.base, identityB.session), "B session refused on A");
    const preflight = async (path2, method, headers) => {
      const res = await fetch(`${b.base}${path2}`, {
        method: "OPTIONS",
        headers: { Origin: "https://elsewhere.example", "Access-Control-Request-Method": method, "Access-Control-Request-Headers": headers }
      });
      check(
        res.status === 204 && res.headers.get("access-control-allow-origin") === "*" && (res.headers.get("access-control-allow-headers") ?? "").includes(headers),
        `preflight ${method} ${path2} answered 204 with wildcard + headers`
      );
    };
    await preflight("/edits", "POST", "content-type");
    await preflight("/recordings/1", "GET", "range");
    for (const path2 of ["/.well-known/qord.json", "/auth/methods", "/recordings/1", "/clips/x/meta", "/edits", "/bots"]) {
      const res = await fetch(`${b.base}${path2}`, { headers: { Origin: "https://elsewhere.example" } });
      check(res.headers.get("access-control-allow-origin") === "*", `GET ${path2} carries wildcard CORS`);
    }
    const home = await fetch(`${b.base}/`, { headers: { Origin: "https://elsewhere.example" } });
    check(home.headers.get("access-control-allow-origin") === null, "static root stays CORS-free");
    console.log(failures === 0 ? "FEDERATION GATE GREEN" : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  } finally {
    if (a) stopSfu(a);
    if (b) stopSfu(b);
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().then((code) => process.exit(code === 0 ? 0 : 1));
