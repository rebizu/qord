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

// tour-batch.ts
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
function awaitIdent(connection, timeoutMs = 5e3) {
  return new Promise((resolve2) => {
    const timer = setTimeout(() => {
      off();
      resolve2(null);
    }, timeoutMs);
    const off = connection.events.add((ev) => {
      if (ev.kind !== "ident") return;
      clearTimeout(timer);
      off();
      resolve2({ user: ev.user, name: ev.name, discrim: ev.discrim, role: ev.role });
    });
  });
}

// ../../packages/protocol/src/uploads.ts
var UPLOAD_ID_CLASS = "[0-9A-HJKMNP-TV-Z]";
var UPLOAD_PATH = new RegExp(`^/u/(${UPLOAD_ID_CLASS}{8})/(.+)$`);

// tour-batch.ts
var REPO = path.resolve(__dirname, "..", "..");
var SHOT_DIR = "/tmp/qord-guide-batch";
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
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => void map.delete(k) };
}
function startSfu(dir) {
  return new Promise((resolve2, reject) => {
    const child = (0, import_node_child_process.spawn)(
      "dotnet",
      ["run", "--project", path.join(REPO, "server", "Qord.Sfu"), "--no-build"],
      {
        // detached → own process group: only a group kill reaches the
        // re-exec'd listener (the owner-reported orphan-SFU exit bug).
        detached: true,
        env: {
          ...process.env,
          QORD_DB: path.join(dir, "gate.db"),
          QORD_RECORDINGS: path.join(dir, "recordings"),
          QORD_CLIPS: path.join(dir, "clips"),
          QORD_UPLOADS: path.join(dir, "uploads"),
          QORD_URLS: "http://127.0.0.1:0"
        },
        stdio: ["ignore", "pipe", "pipe"]
      }
    );
    let out = "";
    const timer = setTimeout(() => reject(new Error(`SFU did not print tokens: ${out}`)), 6e4);
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      const base = out.match(/Now listening on: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
      const boot = out.match(/(boot_[0-9A-Fa-f]+)/)?.[1];
      if (base && boot) {
        clearTimeout(timer);
        resolve2({ proc: child, base, boot });
      }
    });
    child.stderr.on("data", (chunk) => {
      out += String(chunk);
    });
  });
}
function collector(conn) {
  let waiters = [];
  const wake = (ev) => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      const mapped = waiters[i].pred(ev);
      if (mapped !== null && mapped !== void 0) {
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve(mapped);
      }
    }
  };
  conn.events.add(wake);
  return {
    next(pred, ms = 6e3) {
      return new Promise((resolve2) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w.resolve !== resolve2);
          resolve2(null);
        }, ms);
        waiters.push({ pred, resolve: resolve2, timer });
      });
    }
  };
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
  evaluate(expression, timeoutMs = 1e4) {
    return this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, timeoutMs).then((res) => {
      const { result, exceptionDetails } = res;
      if (!result && !exceptionDetails) {
        throw new Error(`evaluate ${expression.slice(0, 40)} failed: ${JSON.stringify(res).slice(0, 200)}`);
      }
      if (exceptionDetails) {
        throw new Error(`evaluate failed: ${JSON.stringify(exceptionDetails)}`);
      }
      return result?.value;
    });
  }
  send(method, params, timeoutMs = 1e4) {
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
function evalInput(selector, value) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}
function evalTextarea(selector, value) {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`;
}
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
async function screenshot(ws, file) {
  const res = await ws.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(res?.data ?? "", "base64"));
  console.log(`  ..  screenshot ${file}`);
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
function killTree(proc) {
  if (proc.pid === void 0) return;
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {
  }
}
async function openPage(debugPort, base) {
  const chrome = (0, import_node_child_process.spawn)(process.env.CHROME_BIN ?? "google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${SHOT_DIR}/profile-${debugPort}`,
    "--no-first-run",
    `${base}/`
  ], { stdio: "ignore", detached: true });
  let page = null;
  const deadline = Date.now() + 25e3;
  while (Date.now() < deadline && !page) {
    try {
      const res = await new Promise((resolve2, reject) => {
        http.get(`http://127.0.0.1:${debugPort}/json/list`, (res2) => {
          let d = "";
          res2.on("data", (c) => d += c);
          res2.on("end", () => resolve2(d));
        }).on("error", reject);
      });
      const targets = JSON.parse(res);
      page = targets.find((t) => t.type === "page" && t.url.startsWith(base)) ?? null;
    } catch {
    }
    if (!page) await new Promise((r) => setTimeout(r, 400));
  }
  if (!page) {
    killTree(chrome);
    throw new Error("chrome never opened the web client");
  }
  const ws = await CdpWs.connect(page.webSocketDebuggerUrl);
  const readyDeadline = Date.now() + 2e4;
  for (; ; ) {
    try {
      if (await ws.evaluate(`document.readyState`) === "complete") break;
    } catch {
    }
    if (Date.now() > readyDeadline) throw new Error("page never reached readyState complete");
    await new Promise((r) => setTimeout(r, 250));
  }
  return { chrome, ws };
}
async function main() {
  console.log("GUIDE batch tour: presence, settings, switcher, editing, typing");
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  let sfu = null;
  let page = null;
  try {
    (0, import_node_child_process.spawnSync)("dotnet", ["build", path.join(REPO, "server", "Qord.Sfu"), "-v", "q"], { stdio: "ignore" });
    fs.cpSync(
      path.join(REPO, "apps", "web", "dist"),
      path.join(REPO, "server", "Qord.Sfu", "bin", "Debug", "net10.0", "webdist"),
      { recursive: true }
    );
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qord-guidebatch-"));
    sfu = await startSfu(dir);
    const wsUrl = sfu.base.replace("http://", "ws://") + "/ws";
    const ownerAuth = new AuthFlow(memoryStore(), webSocketFactory, wsUrl);
    const ownerIdentity = await ownerAuth.claim(sfu.boot, "owner", "general");
    const owner = new SfuConnection({ url: wsUrl, room: "general", name: "owner", token: ownerIdentity.session });
    const ownerBox = collector(owner);
    const ownerId = awaitIdent(owner);
    await owner.connect();
    check(await ownerId !== null, "owner claimed + joined");
    const inviteDone = ownerBox.next((ev) => ev.kind === "invite" && ev.room === "general" ? ev.token : null);
    owner.send(Verbs.inviteMint("general", 9));
    const kimInvite = await inviteDone;
    owner.send(Verbs.channelCreate("media", "text", {}));
    await new Promise((r) => setTimeout(r, 400));
    const debugPort = await freePort();
    page = await openPage(debugPort, sfu.base);
    const ws = page.ws;
    await pollPage(
      ws,
      `document.querySelector('input[placeholder="tok_\u2026 / inv_\u2026"]') !== null`,
      "login form",
      15e3
    );
    await ws.evaluate(evalInput('input[placeholder="alice"]', "kim"));
    await ws.evaluate(evalInput('input[placeholder="tok_\u2026 / inv_\u2026"]', kimInvite));
    await ws.evaluate(`document.querySelector('button.primary').click()`);
    await pollPage(ws, `document.querySelector('.composer') !== null`, "kim in #general", 15e3);
    await ws.evaluate(evalTextarea('.composer textarea[aria-label="message"]', "setting up the tour \u2014 try \u2699 and Ctrl+K"));
    await ws.evaluate(`document.querySelector('.composer button.primary').click()`);
    await new Promise((r) => setTimeout(r, 600));
    await screenshot(ws, `${SHOT_DIR}/34-roster.png`);
    await ws.evaluate(`document.querySelector('button[title="settings"]').click()`);
    await pollPage(ws, `document.querySelector('[aria-label="settings"]') !== null`, "settings opens", 1e4);
    await screenshot(ws, `${SHOT_DIR}/35-settings.png`);
    await ws.evaluate(`(() => { document.querySelector('.settings .close').click(); return true; })()`);
    await new Promise((r) => setTimeout(r, 300));
    await ws.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', ctrlKey: true, bubbles: true }))`);
    await pollPage(ws, `document.querySelector('[aria-label="quick switcher"]') !== null`, "switcher opens", 1e4);
    await ws.evaluate(evalInput('input[aria-label="channel filter"]', "med"));
    await new Promise((r) => setTimeout(r, 400));
    await screenshot(ws, `${SHOT_DIR}/36-quick-switcher.png`);
    await ws.evaluate(`(() => {
      document.querySelector('input[aria-label="channel filter"]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    await ws.evaluate(`(() => {
      const li = [...document.querySelectorAll('.messages li')]
        .find((el) => el.textContent.includes('setting up the tour'));
      li.querySelector('button.edit').click();
      return true;
    })()`);
    await pollPage(ws, `document.querySelector('textarea[aria-label="edit message"]') !== null`, "editor opens", 1e4);
    await ws.evaluate(evalTextarea('textarea[aria-label="edit message"]', "editing works \u2014 author-only, with an (edited) suffix"));
    await ws.evaluate(`document.querySelector('.edit-box button[type="submit"]').click()`);
    await pollPage(ws, `(() => {
      const li = [...document.querySelectorAll('.messages li')]
        .find((el) => el.textContent.includes('(edited)'));
      return li ? true : false;
    })()`, "edited suffix renders", 1e4);
    await screenshot(ws, `${SHOT_DIR}/37-message-edit.png`);
    owner.send(Verbs.typing("general"));
    await pollPage(
      ws,
      `document.querySelector('.typing')?.textContent.includes('owner is typing') === true`,
      "indicator renders",
      6e3
    );
    owner.send(Verbs.msg("owner lands a message \u2014 the indicator clears"));
    await pollPage(ws, `(() => {
      return [...document.querySelectorAll('.messages li')]
        .some((li) => li.textContent.includes('owner lands a message'));
    })()`, "owner message arrives", 1e4);
    await screenshot(ws, `${SHOT_DIR}/38-typing.png`);
    const errs = await ws.evaluate(`JSON.stringify(window.__errs || [])`);
    check(errs === "[]", `zero console errors (${errs})`);
    console.log(failures === 0 ? "GUIDE BATCH TOUR GREEN" : `FAIL (${failures})`);
    return failures;
  } catch (e) {
    console.log(`FAIL  ${e instanceof Error ? e.stack : String(e)}`);
    return 1;
  } finally {
    if (page) {
      killTree(page.chrome);
      page.ws.close();
    }
    if (sfu) killTree(sfu.proc);
    await new Promise((r) => setTimeout(r, 400));
  }
}
void main().then((code) => process.exit(code));
