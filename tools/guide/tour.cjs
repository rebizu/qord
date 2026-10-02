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

// tour.ts
var import_node_child_process = require("node:child_process");
var crypto = __toESM(require("node:crypto"), 1);
var fs = __toESM(require("node:fs"), 1);
var http = __toESM(require("node:http"), 1);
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
    const value2 = token.slice(eq + 1);
    if (key.length === 0) throw new ControlLineFormatError(`empty k=v key in '${token}'`);
    if (key in args) throw new ControlLineFormatError(`duplicate key '${key}'`);
    args[key] = value2;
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
function decodeArg(value2) {
  return decodeURIComponent(value2);
}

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

// tour.ts
var REPO = path.resolve(__dirname, "..", "..");
var IMG = path.join(REPO, "docs", "guide", "img");
var SFU_BIN = path.join(REPO, "server", "Qord.Sfu", "bin", "Debug", "net10.0", "Qord.Sfu");
var BOT_CJS = path.join(REPO, "tools", "bots", "example.cjs");
var failures = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}
function httpGet(url) {
  return new Promise((resolve2, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (c) => data += c);
      res.on("end", () => resolve2(data));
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
    return new Promise((resolve2, reject) => {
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
        resolve2();
      });
      req.on("response", () => reject(new Error("devtools ws: no upgrade")));
      req.on("error", reject);
      req.end();
    });
  }
  evaluate(expression, timeoutMs = 15e3) {
    return this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, timeoutMs).then((res) => {
      const { result, exceptionDetails } = res;
      if (!result && !exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(res).slice(0, 200)}`);
      }
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails).slice(0, 300)}`);
      }
      return result?.value;
    });
  }
  send(method, params, timeoutMs = 15e3) {
    return new Promise((resolve2, reject) => {
      const id = this.nextId++;
      this.pending.set(id, resolve2);
      const payload = Buffer.from(JSON.stringify({ id, method, params }));
      try {
        this.frame(payload, 1);
      } catch (e) {
        this.pending.delete(id);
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
function killTree(proc) {
  if (!proc || proc.pid === void 0) return;
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
  }
}
async function freePort() {
  const net = await import("node:net");
  return new Promise((resolve2, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve2(port));
    });
  });
}
function evalInput(selector, value2) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value2)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}
function evalInputSend(selector, value2) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value2)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.closest('form').requestSubmit();
    return true;
  })()`;
}
function evalClick(label, exact = false) {
  const body = exact ? "t === needle" : "t.includes(needle)";
  return `(() => {
    const needle = ${JSON.stringify(label.toLowerCase())};
    const el = [...document.querySelectorAll('button, li[role="button"], summary')].find(
      (b) => { const t = b.textContent && b.textContent.trim().toLowerCase(); return t && ${body}; });
    if (!el) return false;
    el.click();
    return true;
  })()`;
}
async function pollPage(ws, expression, label, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await ws.evaluate(expression);
    } catch {
      last = void 0;
    }
    if (last && last !== "false") return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  let where = "";
  try {
    where = String(await ws.evaluate(
      `JSON.stringify({ href: location.href, app: document.querySelector('#app') ? document.querySelector('#app').children.length : -1, text: (document.body.textContent || '').replace(/\\s+/g, ' ').slice(0, 160) })`
    ));
  } catch (e) {
    where = `diag failed: ${e instanceof Error ? e.message : String(e)}`;
  }
  throw new Error(`page poll timeout: ${label} (last: ${String(last)}) [${where}]`);
}
async function screenshot(ws, file) {
  const res = await ws.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(IMG, file), Buffer.from(res?.data ?? "", "base64"));
  console.log(`  ..  ${file}`);
}
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function startSfu(name, dbDir, serverName) {
  return new Promise((resolve2, reject) => {
    const child = (0, import_node_child_process.spawn)(SFU_BIN, [], {
      env: {
        ...process.env,
        QORD_DB: path.join(dbDir, `${name}.db`),
        QORD_RECORDINGS: path.join(dbDir, `${name}-recordings`),
        QORD_CLIPS: path.join(dbDir, `${name}-clips`),
        QORD_URLS: "http://127.0.0.1:0",
        Server__Name: serverName
      },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true
    });
    let out = "";
    const timer = setTimeout(() => reject(new Error(`${name}: server did not start (30s)`)), 3e4);
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      const wsMatch = /ws url  : http:\/\/127\.0\.0\.1:(\d+)ws/.exec(out);
      const bootMatch = /(boot_[0-9A-Fa-f]+)/.exec(out);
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
function launchChrome(debugPort, url, tag) {
  return (0, import_node_child_process.spawn)(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    "--window-size=1440,900",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=/tmp/qord-guide-${tag}`,
    "--no-first-run",
    url
  ], { stdio: "ignore", detached: true });
}
async function openPage(base, url, tag) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const debugPort = await freePort();
    try {
      return await openPageOnce(debugPort, base, url, `${tag}-${attempt}`);
    } catch (e) {
      if (attempt === 2) throw e;
      console.log(`  ..  chrome retry for ${url}`);
      await sleep(1500);
    }
  }
  throw new Error("unreachable");
}
async function openPageOnce(debugPort, base, url, tag) {
  const chrome = launchChrome(debugPort, url, tag);
  let page = null;
  const deadline = Date.now() + 45e3;
  while (Date.now() < deadline && !page) {
    try {
      const targets = JSON.parse(await httpGet(`http://127.0.0.1:${debugPort}/json/list`));
      page = targets.find((t) => t.type === "page" && t.url.startsWith(base)) ?? null;
    } catch {
    }
    if (!page) await sleep(400);
  }
  if (!page) {
    let saw = "devtools never answered";
    try {
      saw = (await httpGet(`http://127.0.0.1:${debugPort}/json/list`)).slice(0, 400);
    } catch (e) {
      saw = `list failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    killTree(chrome);
    throw new Error(`chrome never opened ${url}; saw: ${saw}`);
  }
  return { chrome, ws: await attach(page), debugPort };
}
async function attach(page) {
  const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
  const readyDeadline = Date.now() + 2e4;
  for (; ; ) {
    try {
      if (await ws.evaluate(`document.readyState`) === "complete") break;
    } catch {
    }
    if (Date.now() > readyDeadline) throw new Error("page never reached readyState complete");
    await sleep(250);
  }
  return ws;
}
async function navigate(page, url) {
  await page.ws.evaluate(`location.href = ${JSON.stringify(url)}; true`);
  const prefix = url.split("?")[0];
  const deadline = Date.now() + 2e4;
  for (; ; ) {
    try {
      const state = String(await page.ws.evaluate(
        `JSON.stringify({ href: location.href, ready: document.readyState })`
      ));
      const parsed = JSON.parse(state);
      if (parsed.ready === "complete" && parsed.href.startsWith(prefix)) return;
    } catch {
    }
    if (Date.now() > deadline) throw new Error(`navigation timeout: ${url}`);
    await sleep(300);
  }
}
var RawControl = class _RawControl {
  ws;
  buffer = "";
  waiters = [];
  seen = [];
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
  }
  static open(wsUrl) {
    const conn = new _RawControl(wsUrl);
    return new Promise((resolve2, reject) => {
      conn.ws.onopen = () => resolve2(conn);
      conn.ws.onerror = () => reject(new Error("raw control connect failed"));
    });
  }
  send(line) {
    this.ws.send(line + "\n");
  }
  expect(prefix, ms = 8e3) {
    const backlogAt = this.seen.findIndex((l) => prefix.test(l));
    if (backlogAt >= 0) return Promise.resolve(this.seen.splice(backlogAt, 1)[0]);
    return new Promise((resolve2, reject) => {
      const waiter = { prefix, resolve: resolve2 };
      this.waiters.push(waiter);
      setTimeout(() => {
        const at = this.waiters.indexOf(waiter);
        if (at >= 0) this.waiters.splice(at, 1);
        reject(new Error(`timeout waiting for ${prefix}; seen: ${JSON.stringify(this.seen.slice(-12))}`));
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
        for (const waiter of [...this.waiters]) {
          if (waiter.prefix.test(line)) {
            this.waiters.splice(this.waiters.indexOf(waiter), 1);
            const seenAt = this.seen.lastIndexOf(line);
            if (seenAt >= 0) this.seen.splice(seenAt, 1);
            waiter.resolve(line);
          }
        }
      }
    };
  }
};
function value(line, key) {
  const match = new RegExp(`(?:^| )${key}=([^ ]+)`).exec(line);
  return match?.[1] ?? "";
}
function memoryStore() {
  const map = /* @__PURE__ */ new Map();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}
var wsUrlFor = (base) => `ws://${new URL(base).host}/ws`;
async function openControl(base, room, name, token) {
  const conn = await RawControl.open(wsUrlFor(base));
  conn.start();
  conn.send(`JOIN ${room} name=${name}`);
  await conn.expect(/^OK/);
  conn.send(`AUTH ${token}`);
  await conn.expect(/^(OK|IDENT)/);
  return conn;
}
async function main() {
  console.log("Feature-guide screenshot tour");
  (0, import_node_child_process.spawnSync)("pkill", ["-9", "-f", "qord-guide-"]);
  await sleep(500);
  fs.mkdirSync(IMG, { recursive: true });
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "qord-guide-"));
  const webdist = path.join(REPO, "server", "Qord.Sfu", "bin", "Debug", "net10.0", "webdist");
  fs.rmSync(webdist, { recursive: true, force: true });
  fs.cpSync(path.join(REPO, "apps", "web", "dist"), webdist, { recursive: true });
  const served = (fs.readFileSync(path.join(webdist, "index.html"), "utf8").match(/"([^"]*index-[^"]*\.js)"/) ?? [])[1] ?? "";
  const local = (fs.readFileSync(path.join(REPO, "apps", "web", "dist", "index.html"), "utf8").match(/"([^"]*index-[^"]*\.js)"/) ?? [])[1] ?? "";
  check(served === local && served !== "", `webdist refreshed (${served})`);
  const sfuA = await startSfu("a", dbDir, "Qord HQ");
  const base = sfuA.base;
  let sfuB = null;
  let owner = null;
  let mika = null;
  const bots = [];
  console.log(`  ..  server A on ${base}`);
  try {
    owner = await openPage(base, `${base}/`, "owner");
    await pollPage(owner.ws, `document.querySelector('input[placeholder="boot_\u2026"]') !== null`, "setup card", 15e3);
    await screenshot(owner.ws, "02-login-setup-card.png");
    await owner.ws.evaluate(evalInput('input[placeholder="alice"]', "opa"));
    await owner.ws.evaluate(evalInput('input[placeholder="boot_\u2026"]', sfuA.boot));
    await owner.ws.evaluate(evalClick("claim owner account"));
    await pollPage(owner.ws, `document.querySelector('.voice-channel') !== null`, "chat as owner", 15e3);
    check(true, "owner claimed through the setup card");
    const ownerSes = await owner.ws.evaluate(
      `Object.keys(localStorage).find((k) => k.endsWith('.session')) && localStorage.getItem(Object.keys(localStorage).find((k) => k.endsWith('.session')))`
    );
    check(typeof ownerSes === "string" && ownerSes.startsWith("ses_"), "owner session read from the scoped store");
    const ownerCtl = await openControl(base, "general", "opa", ownerSes);
    ownerCtl.send("INVITE_MINT room=general uses=25");
    const invite = value(await ownerCtl.expect(/^INVITE /), "token");
    ownerCtl.send("BOT_MINT name=stagecraft room=vc:general");
    const botVc = value(await ownerCtl.expect(/^BOT /), "token");
    ownerCtl.send("BOT_MINT name=jukebox room=general");
    const botGenLine = await ownerCtl.expect(/^BOT /);
    const botGen = value(botGenLine, "token");
    check(
      invite.startsWith("inv_") && botVc.startsWith("bot_") && botGen.startsWith("bot_"),
      "member invite + two bot tokens minted"
    );
    const mika2 = await openPage(base, `${base}/`, "mika");
    await pollPage(mika2.ws, `document.querySelector('input[placeholder="tok_\u2026 / inv_\u2026"]') !== null`, "mika login", 15e3);
    await mika2.ws.evaluate(evalInput('input[placeholder="alice"]', "mika"));
    await mika2.ws.evaluate(evalInput('input[placeholder="tok_\u2026 / inv_\u2026"]', invite));
    await mika2.ws.evaluate(evalClick("claim invite & join"));
    await pollPage(mika2.ws, `document.querySelector('.voice-channel') !== null`, "mika in chat", 15e3);
    check(true, "mika claimed an invite in her own browser");
    const botLog = (tag) => fs.openSync(`/tmp/qord-guide-${tag}.log`, "a");
    bots.push((0, import_node_child_process.spawn)(
      "node",
      [BOT_CJS, wsUrlFor(base), botVc, "--mixed", "--room", "vc:general"],
      { stdio: ["ignore", botLog("vc"), botLog("vc")], detached: true }
    ));
    bots.push((0, import_node_child_process.spawn)(
      "node",
      [BOT_CJS, wsUrlFor(base), botGen, "--mixed"],
      { stdio: ["ignore", botLog("gen"), botLog("gen")], detached: true }
    ));
    await sleep(4e3);
    const pressVoiceEnter = (page) => page.ws.evaluate(
      `document.querySelector('li.voice-channel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true`
    );
    const joinVoice = async (page, label) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        await pressVoiceEnter(page);
        try {
          await pollPage(page.ws, `document.querySelector('.voice[data-status="joined"]') !== null`, `${label} voice join`, 15e3);
          return;
        } catch (e) {
          if (attempt === 1) throw e;
          console.log(`  ..  ${label} voice join retry`);
        }
      }
    };
    await joinVoice(owner, "opa");
    await joinVoice(mika2, "mika");
    await owner.ws.evaluate(evalClick("camera on"));
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('.hud')].some((h) => h.textContent.includes('local preview'))`,
      "self preview",
      15e3
    );
    await mika2.ws.evaluate(evalClick("camera on"));
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('.tile .hud')].some((h) => h.textContent.includes('mika'))`,
      "mika tile for opa",
      25e3
    );
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('.participants li')].some((p) => p.textContent.includes('stagecraft'))`,
      "stagecraft participant",
      15e3
    );
    await sleep(2500);
    await screenshot(owner.ws, "12-voice-remote-tile.png");
    await owner.ws.evaluate(`[...document.querySelectorAll('.rungs button')].find((b) => b.textContent.trim() === '160\xD7120')?.click(); true`);
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('.hud .cause')].some((c) => c.textContent.includes('pinned'))`,
      "pinned badge",
      1e4
    );
    await screenshot(owner.ws, "14-video-badge-pinned.png");
    await screenshot(mika2.ws, "13-video-two-members.png");
    await owner.ws.evaluate(evalClick("survival mode"));
    await pollPage(owner.ws, `document.querySelector('.survival-tag') !== null`, "survival tag", 1e4);
    await screenshot(owner.ws, "15-survival-mode.png");
    await owner.ws.evaluate(evalClick("survival mode"));
    try {
      await owner.ws.evaluate(evalClick("share screen"));
      await pollPage(owner.ws, `document.querySelector('.tile.screen') !== null`, "screen tile", 12e3);
      await sleep(1200);
      await screenshot(owner.ws, "16-screenshare.png");
      await owner.ws.evaluate(evalClick("stop sharing"));
    } catch {
      console.log("  ..  screenshare unavailable headless \u2014 skipped");
    }
    await owner.ws.evaluate(evalInputSend('input[placeholder^="message #"]', "welcome to qord \u2014 built for bad internet"));
    await mika2.ws.evaluate(evalInputSend('input[placeholder^="message #"]', "quarterfinal highlights are up \u2014 the loss was brutal"));
    await mika2.ws.evaluate(evalInputSend('input[placeholder^="message #"]', "ping me when the vod lands"));
    await sleep(1200);
    await mika2.ws.evaluate(`
      (() => {
        const li = [...document.querySelectorAll('.messages li')].find((m) => m.textContent.includes('welcome to qord'));
        if (!li) return false;
        const buttons = li.querySelectorAll('.quick-reactions button');
        buttons[0]?.click();
        buttons[1]?.click();
        return buttons.length;
      })()`);
    await sleep(1e3);
    await screenshot(owner.ws, "05-chat-messages-reactions.png");
    await owner.ws.evaluate(evalInput('input[placeholder^="search #"]', "quarterfinal"));
    await owner.ws.evaluate(`document.querySelector('form.search').requestSubmit(); true`);
    await pollPage(owner.ws, `document.querySelector('.search-results li') !== null`, "search results", 1e4);
    await screenshot(owner.ws, "06-chat-search.png");
    await owner.ws.evaluate(evalClick("close"));
    await owner.ws.evaluate(evalInput('input[aria-label="sid to record"]', "7"));
    await owner.ws.evaluate(evalClick("rec", true));
    await pollPage(owner.ws, `document.querySelector('.live-badge') !== null`, "rec badge", 1e4);
    await sleep(6e3);
    await owner.ws.evaluate(evalClick("stop", true));
    await pollPage(owner.ws, `document.querySelector('.live-badge') === null`, "rec stopped", 1e4);
    await owner.ws.evaluate(evalClick("rec session", true));
    await sleep(7e3);
    await owner.ws.evaluate(evalClick("stop session", true));
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('.recordings .row')].length >= 2`,
      "recording rows",
      15e3
    );
    await sleep(1e3);
    await screenshot(owner.ws, "17-recordings-panel.png");
    await owner.ws.evaluate(`[...document.querySelectorAll('.recordings ul > li > button.row:not(.session)')][0].click(); true`);
    await pollPage(owner.ws, `document.querySelector('.player canvas') !== null`, "replay player", 1e4);
    await owner.ws.evaluate(evalClick("play", true));
    await sleep(2e3);
    await screenshot(owner.ws, "18-recording-player.png");
    await owner.ws.evaluate(evalClick("cut clip"));
    const durMs = await owner.ws.evaluate(
      `Number(document.querySelector('.player .clip label:nth-of-type(2) input').value)`
    );
    await owner.ws.evaluate(evalInput(".player .clip label:nth-of-type(1) input", String(Math.max(0, durMs - 5e3))));
    await owner.ws.evaluate(evalInput(".player .clip label:nth-of-type(2) input", String(durMs)));
    await owner.ws.evaluate(evalClick("cut & share"));
    try {
      await pollPage(owner.ws, `document.querySelector('.player .clip a.share') !== null`, "clip share link", 25e3);
    } catch (e) {
      console.log("CLIP AREA:", await owner.ws.evaluate(
        `document.querySelector('.player .clip')?.textContent?.slice(0, 300) ?? 'no .clip element'`
      ));
      throw e;
    }
    const clipHref = await owner.ws.evaluate(`document.querySelector('.player .clip a.share').getAttribute('href')`);
    const clipPath = new URL(clipHref).pathname;
    await screenshot(owner.ws, "19-clip-cut-share.png");
    check(clipPath.startsWith("/c/"), `clip shared at ${clipPath}`);
    await owner.ws.evaluate(evalClick("watch together"));
    await pollPage(owner.ws, `document.querySelector('.watchstage') !== null`, "watch stage", 15e3);
    await sleep(2500);
    await screenshot(owner.ws, "22-watch-stage.png");
    await owner.ws.evaluate(evalClick("end watch"));
    await owner.ws.evaluate(`document.querySelector('button.row.session').click(); true`);
    await pollPage(owner.ws, `document.querySelector('.close[onclick], .sessionplayer') !== null`, "session player", 1e4);
    await sleep(1500);
    await screenshot(owner.ws, "21-session-player.png");
    await mika2.ws.evaluate(evalInputSend('input[placeholder^="message #"]', `clip of it: ${base}${clipPath}`));
    await pollPage(owner.ws, `document.body.textContent.includes('clip of it')`, "clip message delivered", 12e3);
    try {
      await pollPage(owner.ws, `document.querySelector('.clipcard') !== null`, "clip card", 12e3);
    } catch (e) {
      console.log("LAST MSGS:", await owner.ws.evaluate(
        `[...document.querySelectorAll('.messages li')].slice(-2).map((li) => li.textContent.slice(0, 160))`
      ));
      throw e;
    }
    await sleep(1200);
    await screenshot(owner.ws, "07-chat-clip-card.png");
    await navigate(mika2, `${base}${clipPath}`);
    await pollPage(mika2.ws, `document.querySelector('canvas') !== null`, "clip page", 12e3);
    await mika2.ws.evaluate(evalClick("play", true));
    await sleep(2e3);
    await screenshot(mika2.ws, "20-clip-page.png");
    const recLine = await ownerCtl.expect(/^RECORDING rec=/);
    const recId = value(recLine, "rec");
    const editRes = await fetch(
      `${base}/edits?token=${encodeURIComponent(ownerSes)}&room=general&title=${encodeURIComponent("guide edit")}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lanes: { video: 1, audio: 1 },
          segments: [{ lane: { kind: "video", index: 0 }, source: { kind: "recording", id: Number(recId) }, fromUs: 0, toUs: 6e8, startUs: 0 }]
        })
      }
    );
    const minted = await editRes.json();
    check(editRes.ok && !!minted.id, `edit created: ${minted.id}`);
    await navigate(mika2, `${base}/edit/${minted.id}`);
    await pollPage(mika2.ws, `document.querySelector('canvas') !== null`, "editor canvas", 25e3);
    await sleep(4e3);
    await screenshot(mika2.ws, "23-editor-timeline.png");
    const editorId = String(minted.id);
    const shareRes = await fetch(`${base}/edits/${editorId}/share?token=${encodeURIComponent(ownerSes)}`, { method: "POST" });
    const shareBody = await shareRes.json();
    check(shareRes.ok && !!shareBody.share, `edit share minted: ${shareBody.share}`);
    await navigate(mika2, `${base}/e/${shareBody.share}`);
    await pollPage(mika2.ws, `document.querySelector('canvas') !== null`, "edit share page", 15e3);
    await sleep(2500);
    await screenshot(mika2.ws, "24-edit-share-replay.png");
    const mikaMsg = await ownerCtl.expect(/MSG .*quarterfinal/);
    const mikaUid = value(mikaMsg, "user");
    check(!!mikaUid, `mika's account id from the MSG relay: ${mikaUid}`);
    ownerCtl.send(`ROLE_SET user=${mikaUid} role=moderator`);
    await ownerCtl.expect(/^ROLE /);
    const botUid = value(botGenLine, "id");
    await navigate(mika2, `${base}/`);
    await pollPage(mika2.ws, `document.querySelector('.voice-channel') !== null`, "mika back in chat", 2e4);
    try {
      await pollPage(
        mika2.ws,
        `[...document.querySelectorAll('.members li')].some((li) => li.textContent.includes('jukebox'))`,
        "mika member list complete",
        2e4
      );
    } catch (e) {
      console.log("MIKA WIRE:", await mika2.ws.evaluate(
        `JSON.stringify((window.__wslog ?? []).filter((l) => /^(MEMBERS|JOINED|LEFT|OK|IDENT|PUBS)/.test(l)))`
      ));
      throw e;
    }
    await mika2.ws.evaluate(`document.querySelector('button[title^="moderate opa"]')?.click(); true`);
    await pollPage(mika2.ws, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'kick')`, "member actions", 8e3);
    await screenshot(mika2.ws, "27-member-actions.png");
    await mika2.ws.evaluate(`document.querySelector('button[title^="moderate opa"]')?.click(); true`);
    const jukeboxUid = value(botGenLine, "id");
    ownerCtl.send(`BAN room=general user=${jukeboxUid} reason=guide screenshot`);
    await ownerCtl.expect(/^BANNED|^OK/);
    await owner.ws.evaluate(evalClick("bans (mod)"));
    await pollPage(owner.ws, `[...document.querySelectorAll('.banlist li')].length > 0`, "ban row", 1e4);
    await screenshot(owner.ws, "28-ban-list.png");
    ownerCtl.send(`UNBAN room=general user=${jukeboxUid}`);
    await ownerCtl.expect(/^OK/);
    await owner.ws.evaluate(evalClick("bans (mod)"));
    await owner.ws.evaluate(evalClick("invites (admin)"));
    await pollPage(owner.ws, `document.querySelector('.invites ul li') !== null`, "invite row", 1e4);
    await screenshot(owner.ws, "29-invites-panel.png");
    await owner.ws.evaluate(evalClick("invites (admin)"));
    await owner.ws.evaluate(evalClick("channel settings"));
    await pollPage(
      owner.ws,
      `[...document.querySelectorAll('details')].some((d) => d.open && d.textContent.includes('channel settings'))`,
      "channel settings open",
      8e3
    );
    await screenshot(owner.ws, "30-channel-settings.png");
    await owner.ws.evaluate(evalClick("channel settings"));
    await owner.ws.evaluate(evalClick("audit trail"));
    await sleep(600);
    await owner.ws.evaluate(evalClick("query", true));
    try {
      await pollPage(
        owner.ws,
        `[...document.querySelectorAll('.audit li')].length > 0`,
        "audit rows",
        1e4
      );
    } catch (e) {
      console.log("AUDIT AREA:", await owner.ws.evaluate(
        `document.querySelector('.audit')?.textContent?.replace(/\\s+/g, ' ')?.slice(0, 220) ?? 'no .audit'`
      ));
      throw e;
    }
    await screenshot(owner.ws, "31-audit-trail.png");
    ownerCtl.send(Verbs.channelUpdate("general", { discoverable: true }));
    await ownerCtl.expect(/^OK/);
    ownerCtl.send(`SESSION_REVOKE token=${ownerSes}`);
    await ownerCtl.expect(/^OK/);
    await owner.ws.evaluate(
      `Object.keys(localStorage).filter((k) => k.endsWith('.session')).forEach((k) => localStorage.removeItem(k)); location.reload(); true`
    );
    await pollPage(owner.ws, `document.querySelector('input[placeholder="tok_\u2026 / inv_\u2026"]') !== null`, "classic login", 12e3);
    await screenshot(owner.ws, "01-login-classic.png");
    for (let attempt = 0; attempt < 3; attempt++) {
      await owner.ws.evaluate(evalClick("browse channels"));
      try {
        await pollPage(
          owner.ws,
          `[...document.querySelectorAll('.browser li button')].length > 0`,
          "channel browser open",
          6e3
        );
        break;
      } catch {
        console.log("  ..  channel browser retry (re-login first)");
        await owner.ws.evaluate(evalClick("log out", true));
        await pollPage(owner.ws, `document.querySelector('input[placeholder="tok_\u2026 / inv_\u2026"]') !== null`, "classic login again", 12e3);
      }
    }
    await screenshot(owner.ws, "04-channel-browser.png");
    await owner.ws.evaluate(evalClick("browse channels"));
    await owner.ws.evaluate(evalClick("servers (1)"));
    await sleep(400);
    await owner.ws.evaluate(evalClick("+ add server"));
    try {
      await pollPage(owner.ws, `document.querySelector('input[placeholder*="join link"]') !== null`, "add server input", 8e3);
    } catch (e) {
      console.log("LOGIN BUTTONS:", await owner.ws.evaluate(
        `JSON.stringify([...document.querySelectorAll('button, a')].map((b) => b.textContent.trim()).filter(Boolean))`
      ));
      throw e;
    }
    await screenshot(owner.ws, "32-server-switcher.png");
    sfuB = await startSfu("b", dbDir, "Beta Hub");
    console.log(`  ..  server B on ${sfuB.base}`);
    const bStore = memoryStore();
    await new AuthFlow(bStore, webSocketFactory, wsUrlFor(sfuB.base)).claim(sfuB.boot, "owner", "general");
    const bCtl = await openControl(sfuB.base, "general", "owner", bStore.get("qord.session"));
    bCtl.send("INVITE_MINT room=general uses=1");
    const inviteB = value(await bCtl.expect(/^INVITE /), "token");
    await navigate(owner, `${base}/?join=${encodeURIComponent(`${sfuB.base}/join/${inviteB}`)}`);
    await pollPage(owner.ws, `document.body.textContent.includes('Beta Hub')`, "foreign join dialog", 15e3);
    await sleep(1500);
    await screenshot(owner.ws, "33-foreign-join.png");
  } finally {
    for (const bot of bots) killTree(bot);
    killTree(sfuB?.proc ?? null);
    killTree(sfuA.proc);
    for (const page of [owner, mika]) {
      if (page) {
        killTree(page.chrome);
        page.ws.close();
      }
    }
  }
  console.log(failures === 0 ? "GUIDE TOUR GREEN" : `GUIDE TOUR: ${failures} FAILURES`);
  return failures;
}
void main().then((code) => process.exit(code));
