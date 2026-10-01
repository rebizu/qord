"use strict";
(() => {
  // packages/protocol/src/line.ts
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
      const base2 = `SEARCH room=${encodeURIComponent(room)} q=${encodeURIComponent(q)}`;
      return limit === void 0 ? base2 : `${base2} limit=${limit}`;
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
  function decodeArg(value) {
    return decodeURIComponent(value);
  }

  // packages/protocol/src/connection.ts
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

  // packages/protocol/src/recordings.ts
  var RecordingListCollector = class {
    expected = null;
    collected = [];
    push(event) {
      const ev = event;
      if (ev.kind === "recordings" && typeof ev.count === "number") {
        this.expected = ev.count;
      } else if (ev.kind === "recordingRow") {
        this.collected.push({
          rec: ev.rec,
          room: ev.room,
          publisher: ev.publisher,
          startedMs: ev.startedMs,
          endedMs: ev.endedMs,
          sizeBytes: ev.sizeBytes,
          state: ev.state,
          sess: ev.sess ?? 0
        });
      }
    }
    /** True once the count line arrived and every promised row is present
     * (a listing that never sends rows completes immediately). */
    done() {
      return this.expected !== null && this.collected.length >= this.expected;
    }
    rows() {
      return this.collected;
    }
  };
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
  var SessionListCollector = class {
    expected = null;
    collected = [];
    push(event) {
      const ev = event;
      if (ev.kind === "sessions" && typeof ev.count === "number") {
        this.expected = ev.count;
      } else if (ev.kind === "sessionRow") {
        this.collected.push({
          sess: ev.sess,
          room: ev.room,
          startedMs: ev.startedMs,
          endedMs: ev.endedMs,
          recordings: ev.recordings,
          state: ev.state
        });
      }
    }
    done() {
      return this.expected !== null && this.collected.length >= this.expected;
    }
    rows() {
      return this.collected;
    }
  };

  // packages/protocol/src/clips.ts
  function boundFetch(options) {
    return options.fetch ?? ((...args) => fetch(...args));
  }
  function base(options) {
    return stripSlash(options.baseUrl);
  }
  function stripSlash(url) {
    return url.replace(/\/+$/, "");
  }
  async function listClips(options) {
    const fetchFn = boundFetch(options);
    try {
      const response = await fetchFn(
        `${base(options)}/recordings/${options.recordingId}/clips?token=${options.token}`
      );
      if (!response.ok)
        return { ok: false, status: response.status };
      const rows = await response.json();
      return {
        ok: true,
        clips: rows.map((row) => ({
          id: Number(row["id"] ?? 0),
          uploader: typeof row["uploader"] === "string" ? row["uploader"] : null,
          shareId: String(row["shareId"] ?? ""),
          sizeBytes: Number(row["sizeBytes"] ?? 0),
          durationMs: Number(row["durationMs"] ?? 0),
          createdMs: Number(row["createdMs"] ?? 0)
        }))
      };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  // packages/protocol/src/edits.ts
  async function mintEditShare(options) {
    const fetchFn = options.fetch ?? ((...args) => fetch(...args));
    const baseUrl = options.baseUrl.replace(/\/+$/, "");
    try {
      const response = await fetchFn(
        `${baseUrl}/edits/${options.editId}/share?token=${options.token}`,
        { method: "POST" }
      );
      if (!response.ok)
        return { ok: false, status: response.status };
      const payload = await response.json();
      return { ok: true, share: String(payload["share"] ?? "") };
    } catch {
      return { ok: false, status: 0 };
    }
  }
  function editShareUrl(baseUrl, shareId) {
    return `${baseUrl.replace(/\/+$/, "")}/e/${shareId}`;
  }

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

  // packages/editor/src/snap.ts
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
  function bestTarget(ref, targets, threshold) {
    let best = null;
    let bestDist = Infinity;
    for (const t of targets) {
      const dist = Math.abs(ref - t);
      if (dist <= threshold && dist < bestDist) {
        best = { shift: t - ref, guide: t };
        bestDist = dist;
      }
    }
    return best;
  }
  function snapOverlayPosition(anchor, box, others, width, height, threshold) {
    const xTargets = [0, width / 2, width];
    const yTargets = [0, height / 2, height];
    for (const o of others) {
      xTargets.push(o.x, o.x + o.w / 2, o.x + o.w);
      yTargets.push(o.y, o.y + o.h / 2, o.y + o.h);
    }
    const refsX = [box.x, box.x + box.w / 2, box.x + box.w];
    const refsY = [box.y, box.y + box.h / 2, box.y + box.h];
    let xShift = 0;
    let yShift = 0;
    const guides2 = { x: [], y: [] };
    const bestX = refsX.map((ref) => bestTarget(ref, xTargets, threshold)).filter((b) => b !== null).sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
    if (bestX) {
      xShift = bestX.shift;
      guides2.x.push(bestX.guide);
    }
    const bestY = refsY.map((ref) => bestTarget(ref, yTargets, threshold)).filter((b) => b !== null).sort((a, b) => Math.abs(a.shift) - Math.abs(b.shift))[0];
    if (bestY) {
      yShift = bestY.shift;
      guides2.y.push(bestY.guide);
    }
    return { x: anchor.x + xShift, y: anchor.y + yShift, guides: guides2 };
  }

  // packages/editor/src/history.ts
  var HistoryStack = class {
    constructor(initial, cap = 100) {
      this.cap = cap;
      if (cap < 1) throw new Error("history cap must be \u2265 1");
      this.stack = [initial];
      this.index = 0;
    }
    cap;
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

  // packages/editor/src/export.ts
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
  function moveOverlay(overlays, index, delta) {
    const next = [...overlays];
    const target = index + delta;
    if (index < 0 || index >= next.length || target < 0 || target >= next.length || delta === 0) {
      return next;
    }
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    return next;
  }
  function overlaysActiveAt(edl, us) {
    return (edl.overlays ?? []).filter((ov) => us >= ov.startUs && us < ov.endUs);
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

  // packages/editor/src/peaks.ts
  function computePeaks(samples, fromSample, toSample, buckets) {
    const min = new Float32Array(buckets);
    const max = new Float32Array(buckets);
    if (buckets <= 0 || toSample <= fromSample) return { min, max };
    const span = toSample - fromSample;
    for (let b = 0; b < buckets; b++) {
      const start2 = fromSample + Math.floor(b * span / buckets);
      const end = fromSample + Math.floor((b + 1) * span / buckets);
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = start2; i < end; i++) {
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
    const start2 = Math.max(0, fromSample);
    const end = Math.min(samples.length, toSample);
    if (end <= start2) return 0;
    let sum = 0;
    for (let i = start2; i < end; i++) {
      const v = samples[i];
      sum += v * v;
    }
    return Math.sqrt(sum / (end - start2));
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

  // packages/editor/src/scrub.ts
  function scrubSourceUs(seg, frac) {
    const clamped = Math.max(0, Math.min(1, frac));
    return seg.fromUs + Math.round(clamped * (seg.toUs - seg.fromUs));
  }
  function createScrubGate(options) {
    const decode = options.decode;
    const now = options.now ?? (() => performance.now());
    const intervalMs = options.intervalMs;
    let inFlight = false;
    let parked = null;
    let hasParked = false;
    let lastStart = -Infinity;
    const start2 = (req) => {
      inFlight = true;
      lastStart = now();
      void decode(req).catch(() => {
      }).finally(() => {
        inFlight = false;
        if (hasParked) {
          const next = parked;
          parked = null;
          hasParked = false;
          start2(next);
        }
      });
    };
    return {
      request(req) {
        if (inFlight) {
          parked = req;
          hasParked = true;
          return;
        }
        if (now() - lastStart >= intervalMs) start2(req);
        else {
          parked = req;
          hasParked = true;
        }
      },
      cancel() {
        parked = null;
        hasParked = false;
      }
    };
  }

  // packages/editor/src/index.ts
  function segmentAudioParams(seg, us) {
    return { gain: (seg.gain ?? 1) * fadeAlpha(seg, us), pan: seg.pan ?? 0 };
  }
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

  // tools/editor/state.ts
  var ZOOMS = [1, 2, 4, 8, 16];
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
  function commitHistory() {
    if (editor.history && editor.edl) editor.history.commit(JSON.stringify(editor.edl));
    syncHistoryButtons();
  }
  function syncHistoryButtons() {
    const undoBtn = document.getElementById("btn-undo");
    const redoBtn = document.getElementById("btn-redo");
    if (undoBtn) undoBtn.disabled = !editor.history?.canUndo;
    if (redoBtn) redoBtn.disabled = !editor.history?.canRedo;
  }
  function magnet(rawUs, targets, thresholdUs) {
    return editor.snapEnabled ? snapTo(rawUs, targets, thresholdUs) : rawUs;
  }

  // packages/qov/src/qov-types.ts
  var QOV_FLAG_HAS_ALPHA = 1;
  var QOV_FLAG_HAS_MOTION = 2;
  var QOV_FLAG_HAS_INDEX = 4;
  var QOV_FLAG_EXP_GOLOB = 8;
  var QOV_FLAG_INTRA_REFRESH = 16;
  var QOV_FLAG_LOSSY_MODE = 32;
  var QOV_FLAG_DCT_ENABLED = 64;
  var QOV_FLAG_INTRA_DCT_KF = 128;
  var QOV_VERSION_LOSSY = 3;
  var QOV_MAX_DIMENSION = 16384;
  var QOV_MAX_PIXELS = 8192 * 8192;
  var QOV_COLORSPACE_SRGB = 0;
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

  // packages/qov/src/lz4.ts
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
  function rangeEncode(input) {
    const model = new RcModel();
    const out = [];
    let low = 0;
    let range = 4294967295;
    let cache2 = 0;
    let cacheSize = 1;
    const shiftLow = () => {
      if (low % 4294967296 < 4278190080 || low >= 4294967296) {
        const carry = Math.floor(low / 4294967296);
        let temp = cache2;
        do {
          out.push(temp + carry & 255);
          temp = 255;
        } while (--cacheSize !== 0);
        cache2 = Math.floor(low / 16777216) & 255;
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

  // packages/qov/src/color-utils.ts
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

  // packages/qov/src/exp-golomb.ts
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
            const base2 = inBand ? pred : plane[idx];
            plane[idx] = Math.max(0, Math.min(255, base2 + res));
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
            const base2 = inBand ? pred : plane[idx];
            plane[idx] = Math.max(0, Math.min(255, base2 + res));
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
    channels;
    samplerate;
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

  // packages/qov/src/qov-encoder.ts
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
        const start2 = Math.max(pos, offset);
        const end = offset + len;
        if (end > start2) {
          out.set(buf.subarray(start2 - offset, end - offset), outPos);
          outPos += end - start2;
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
      const start2 = this.buffer.getSize();
      this.writeU8(QOV_CHUNK_SYNC);
      this.writeU8(0);
      this.writeU32(8);
      this.writeU32(timestamp);
      this.writeU8(81);
      this.writeU8(79);
      this.writeU8(86);
      this.writeU8(83);
      this.writeU32(frameNumber);
      this.emitChunk(start2);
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
    emitChunk(start2) {
      if (!this.onChunk) return;
      const bytes = this.buffer.sliceFrom(start2);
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
      const start2 = this.buffer.getSize();
      this.buffer.writeByte(QOV_CHUNK_AUDIO);
      this.buffer.writeByte(QOV_CHUNK_AUDIO_FLAG_OPUS);
      this.buffer.writeU32(packet.length);
      this.buffer.writeU32(timestamp);
      for (let i = 0; i < packet.length; i++) {
        this.buffer.writeByte(packet[i]);
      }
      this.emitChunk(start2);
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
  function durationsOf(catalog) {
    const map = {};
    for (const entry of catalog) {
      map[entry.source.kind === "recording" ? `recording:${entry.source.id}` : `clip:${entry.source.shareId}`] = entry.durationUs;
    }
    return map;
  }
  function sameSource(a, b) {
    return a.kind === b.kind && a.kind === "recording" && b.kind === "recording" ? a.id === b.id : a.kind === "clip" && b.kind === "clip" && a.shareId === b.shareId;
  }
  function sourceKeyOf(source) {
    return source.kind === "recording" ? `recording:${source.id}` : `clip:${source.shareId}`;
  }
  function frameIndexAt(stats, us, t0Us = 0) {
    return chunkIndexAt(stats.chunks, us, t0Us);
  }
  function waitUntil(cond, ms) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + ms;
      const timer = setInterval(() => {
        if (cond()) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() > deadline) {
          clearInterval(timer);
          reject(new Error("timed out"));
        }
      }, 50);
    });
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

  // tools/editor/waveforms.ts
  var peaksCache = /* @__PURE__ */ new Map();
  var PEAKS_CACHE_MAX = 400;
  var computing = /* @__PURE__ */ new Map();
  function cachedPeaks(sourceKey2, from, to, buckets, samples) {
    const key = `${sourceKey2}:${from}:${to}:${buckets}`;
    const hit = peaksCache.get(key);
    if (hit) return hit;
    const inFlight = computing.get(key);
    if (inFlight) return null;
    if (to - from <= CHUNK) {
      const entry = computePeaks(samples, from, to, buckets);
      peaksCache.set(key, entry);
      if (peaksCache.size > PEAKS_CACHE_MAX) {
        peaksCache.delete(peaksCache.keys().next().value);
      }
      return entry;
    }
    const job = computeChunked(samples, from, to, buckets).then((entry) => {
      peaksCache.set(key, entry);
      if (peaksCache.size > PEAKS_CACHE_MAX) {
        peaksCache.delete(peaksCache.keys().next().value);
      }
      computing.delete(key);
      return entry;
    });
    computing.set(key, job);
    return null;
  }
  var CHUNK = 2e6;
  async function computeChunked(samples, from, to, buckets) {
    const min = new Float32Array(buckets);
    const max = new Float32Array(buckets);
    for (let s = from; s < to; s += CHUNK) {
      const part = computePeaks(samples, s, Math.min(to, s + CHUNK), buckets);
      for (let b = 0; b < buckets; b++) {
        min[b] = Math.min(min[b], part.min[b]);
        max[b] = Math.max(max[b], part.max[b]);
      }
      if (s + CHUNK < to) await Promise.resolve();
    }
    return { min, max };
  }
  function attachWaveform(block, seg, track, duration) {
    const innerWidth = editor.tracksInner?.clientWidth ?? 0;
    if (innerWidth <= 0) return;
    const pxWidth = Math.max(1, Math.round((seg.toUs - seg.fromUs) / duration * innerWidth));
    const canvas = document.createElement("canvas");
    canvas.width = pxWidth;
    canvas.height = 40;
    canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;opacity:0.55;";
    block.appendChild(canvas);
    const sourceKey2 = sourceKeyOf(seg.source);
    const fromSample = Math.floor(seg.fromUs / 1e6 * track.rate);
    const toSample = Math.min(Math.floor(seg.toUs / 1e6 * track.rate), track.samples.length);
    const entry = cachedPeaks(sourceKey2, fromSample, toSample, pxWidth, track.samples);
    const ctx = canvas.getContext("2d");
    const h = canvas.height;
    ctx.clearRect(0, 0, pxWidth, h);
    if (entry === null) return;
    drawWave(ctx, entry, pxWidth, h);
  }
  function drawWave(ctx, entry, pxWidth, h) {
    ctx.clearRect(0, 0, pxWidth, h);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    const mid = h / 2;
    for (let x = 0; x < pxWidth; x++) {
      const lo = Math.max(-1, entry.min[x]);
      const hi = Math.min(1, entry.max[x]);
      const top = mid - hi * (mid - 2);
      const bottom = mid - lo * (mid - 2);
      ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
    }
  }

  // tools/editor/thumbnails.ts
  var THUMB_W = 48;
  var cache = /* @__PURE__ */ new Map();
  var CACHE_MAX = 300;
  var pending = /* @__PURE__ */ new Map();
  function cachePut(key, entry) {
    cache.set(key, entry);
    if (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }
  function coverFitCanvas(frame, outW, outH, headerWidth, headerHeight) {
    const thumb = document.createElement("canvas");
    thumb.width = outW;
    thumb.height = outH;
    const tctx = thumb.getContext("2d");
    const scale = Math.max(outW / headerWidth, outH / headerHeight);
    const dw = headerWidth * scale;
    const dh = headerHeight * scale;
    const tmp = new OffscreenCanvas(headerWidth, headerHeight);
    const t = tmp.getContext("2d");
    t.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), headerWidth, headerHeight), 0, 0);
    tctx.drawImage(tmp, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
    return thumb;
  }
  async function decodeFrameCanvas(media, sourceKey2, sourceUs, outW, outH) {
    const stats = media.decoder.getFileStats();
    if (!stats) return null;
    const key = `${sourceKey2}:scrub:${sourceUs}:${outW}x${outH}`;
    const hit = cache.get(key);
    if (hit?.canvas) return hit.canvas;
    const target = frameIndexAt(stats, sourceUs, media.t0Us);
    const job = (async () => {
      const prev = pending.get(sourceKey2) ?? Promise.resolve();
      await prev;
      const frame = await media.decoder.decodeFrame(target);
      if (!frame) return null;
      const header = media.decoder.getHeader();
      const thumb = coverFitCanvas(frame, outW, outH, header?.width ?? 160, header?.height ?? 120);
      cachePut(key, { canvas: thumb });
      return thumb;
    })();
    const tracked = job.finally(() => {
      if (pending.get(sourceKey2) === tracked) pending.delete(sourceKey2);
    });
    pending.set(sourceKey2, tracked);
    return tracked;
  }
  function attachThumbnails(block, seg, media, duration) {
    const innerWidth = editor.tracksInner?.clientWidth ?? 0;
    if (innerWidth <= 0) return;
    const pxWidth = Math.max(1, Math.round((seg.toUs - seg.fromUs) / duration * innerWidth));
    const thumbH = 42;
    const canvas = document.createElement("canvas");
    canvas.width = pxWidth;
    canvas.height = thumbH;
    canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;";
    block.appendChild(canvas);
    const sourceKey2 = sourceKeyOf(seg.source);
    const stats = media.decoder.getFileStats();
    if (!stats) return;
    const count = Math.ceil(pxWidth / THUMB_W);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#101216";
    ctx.fillRect(0, 0, pxWidth, thumbH);
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      const sourceUs = seg.fromUs + Math.round(frac * (seg.toUs - seg.fromUs));
      const key = `${sourceKey2}:${sourceUs}:${thumbH}`;
      const hit = cache.get(key);
      if (hit?.canvas) {
        ctx.drawImage(hit.canvas, i * THUMB_W, 0);
        continue;
      }
      if (hit) continue;
      cachePut(key, { canvas: null });
      const target = frameIndexAt(stats, sourceUs, media.t0Us);
      const job = (async () => {
        const prev = pending.get(sourceKey2) ?? Promise.resolve();
        await prev;
        const frame = await media.decoder.decodeFrame(target);
        if (!frame) return;
        const header = media.decoder.getHeader();
        const thumb = coverFitCanvas(frame, THUMB_W, thumbH, header?.width ?? 160, header?.height ?? 120);
        cachePut(key, { canvas: thumb });
        if (canvas.isConnected) {
          ctx.drawImage(thumb, i * THUMB_W, 0);
        }
      })();
      pending.set(sourceKey2, job.finally(() => {
        if (pending.get(sourceKey2) === job) pending.delete(sourceKey2);
      }));
    }
  }

  // tools/editor/segment-scrub.ts
  var TOOLTIP_W = 192;
  var TOOLTIP_H = 108;
  var tooltip = null;
  var tooltipTime = null;
  var tooltipBox = null;
  function ensureTooltip() {
    if (tooltipBox) return tooltipBox;
    const box = document.createElement("div");
    box.id = "scrub-tooltip";
    box.style.cssText = [
      "position:fixed",
      "z-index:60",
      "pointer-events:none",
      "display:none",
      "flex-direction:column",
      "align-items:center",
      "gap:2px",
      "background:rgba(7,10,16,0.92)",
      "border:1px solid #2a3847",
      "border-radius:8px",
      "padding:6px",
      "box-shadow:0 10px 30px rgba(0,0,0,0.55)"
    ].join(";");
    const canvas = document.createElement("canvas");
    canvas.width = TOOLTIP_W;
    canvas.height = TOOLTIP_H;
    canvas.style.cssText = "border-radius:5px;background:#000;max-width:none;";
    const label = document.createElement("span");
    label.style.cssText = "font:10px ui-monospace,monospace;color:#9fb2c9;font-variant-numeric:tabular-nums;";
    box.append(canvas, label);
    document.body.appendChild(box);
    tooltipBox = box;
    tooltip = canvas;
    tooltipTime = label;
    return box;
  }
  function showTooltip(x, y) {
    const box = ensureTooltip();
    box.style.display = "flex";
    const w = TOOLTIP_W + 14;
    const flip = x + w + 16 > window.innerWidth;
    box.style.left = `${flip ? x - w - 12 : x + 16}px`;
    box.style.top = `${Math.max(8, Math.min(window.innerHeight - TOOLTIP_H - 50, y - TOOLTIP_H / 2))}px`;
  }
  function hideTooltip() {
    if (tooltipBox) tooltipBox.style.display = "none";
  }
  var gate = createScrubGate({
    intervalMs: 100,
    decode: async ({ media, key, sourceUs, x, y }) => {
      const canvas = await decodeFrameCanvas(media, key, sourceUs, TOOLTIP_W, TOOLTIP_H);
      if (!canvas || !tooltipBox || tooltipBox.style.display === "none") return;
      const ctx = tooltip.getContext("2d");
      ctx.drawImage(canvas, 0, 0);
      if (tooltipTime) tooltipTime.textContent = `${(sourceUs / 1e6).toFixed(2)} s`;
      void x;
      void y;
    }
  });
  function attachSegmentScrub(block, seg, media) {
    const key = sourceKeyOf(seg.source);
    let dragging = false;
    const sourceUsAt = (clientX) => {
      const rect = block.getBoundingClientRect();
      const frac = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
      return scrubSourceUs(seg, frac);
    };
    block.addEventListener("pointerdown", () => {
      dragging = true;
      gate.cancel();
      hideTooltip();
    });
    block.addEventListener("pointerup", () => {
      dragging = false;
    });
    block.addEventListener("pointerleave", () => {
      if (!dragging) {
        gate.cancel();
        hideTooltip();
      }
    });
    block.addEventListener("pointermove", (ev) => {
      if (dragging) return;
      const sourceUs = sourceUsAt(ev.clientX);
      showTooltip(ev.clientX, ev.clientY);
      gate.request({ media, key, sourceUs, x: ev.clientX, y: ev.clientY });
    });
  }

  // tools/editor/timeline.ts
  var $ = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  function renderTimeline(edl, catalog, clock, director, ctx, audioCtx) {
    editor.edl = edl;
    editor.catalog = catalog;
    editor.clock = clock;
    editor.director = director;
    editor.ctx = ctx;
    editor.audioCtx = audioCtx;
    const timeline = $("timeline");
    timeline.textContent = "";
    const duration = Math.max(1, clock.duration);
    $("dock-dur").textContent = `${(clock.duration / 1e6).toFixed(1)} s`;
    const inner = document.createElement("div");
    inner.id = "tracks-inner";
    inner.style.position = "relative";
    inner.style.height = "100%";
    inner.style.width = `${ZOOMS[editor.zoomIndex] * 100}%`;
    timeline.appendChild(inner);
    editor.tracksInner = inner;
    const ruler = document.createElement("div");
    ruler.className = "ruler";
    const pxTotal = timeline.clientWidth * ZOOMS[editor.zoomIndex];
    const steps = [5e5, 1e6, 2e6, 5e6, 1e7, 3e7, 6e7];
    const tickStepUs = steps.find((step) => step / duration * pxTotal >= 60) ?? steps[steps.length - 1];
    for (let t = 0; t <= clock.duration; t += tickStepUs) {
      const tick = document.createElement("div");
      tick.className = `tick${t % (tickStepUs * 5) === 0 ? " major" : ""}`;
      tick.style.left = `${t / duration * 100}%`;
      const label = document.createElement("span");
      label.textContent = t % 6e7 === 0 ? `${Math.round(t / 6e7)}m` : `${(t / 1e6).toFixed(t % 1e6 === 0 ? 0 : 1)}s`;
      tick.appendChild(label);
      ruler.appendChild(tick);
    }
    inner.appendChild(ruler);
    const laneDefs = [];
    for (let i = edl.lanes.video - 1; i >= 0; i--) laneDefs.push({ kind: "video", index: i });
    for (let i = 0; i < edl.lanes.audio; i++) laneDefs.push({ kind: "audio", index: i });
    for (const lane of laneDefs) {
      const row = document.createElement("div");
      row.className = "lane";
      const label = document.createElement("span");
      label.className = "label";
      label.textContent = `${lane.kind} ${lane.index}`;
      row.appendChild(label);
      for (const seg of edl.segments) {
        if (seg.lane.kind !== lane.kind || seg.lane.index !== lane.index) continue;
        row.appendChild(segmentBlock(seg, edl, clock, duration, timeline));
      }
      inner.appendChild(row);
    }
    const playhead = document.createElement("div");
    playhead.className = "playhead";
    playhead.id = "playhead";
    inner.appendChild(playhead);
  }
  function setZoom(index) {
    const next = Math.max(0, Math.min(index, ZOOMS.length - 1));
    if (next === editor.zoomIndex) return;
    editor.zoomIndex = next;
    if (editor.edl && editor.clock && editor.director && editor.ctx && editor.audioCtx) {
      renderTimeline(editor.edl, editor.catalog ?? [], editor.clock, editor.director, editor.ctx, editor.audioCtx);
    }
  }
  function syncToolButtons(clock) {
    const split = document.getElementById("btn-split");
    const remove = document.getElementById("btn-delete");
    if (!split || !remove) return;
    const sel = editor.selected;
    let splittable = false;
    if (sel && clock) {
      const endUs = sel.startUs + (sel.toUs - sel.fromUs);
      splittable = clock.position > sel.startUs + 1e3 && clock.position < endUs - 1e3;
    }
    split.disabled = !splittable;
    remove.disabled = !sel;
    const selDur = document.getElementById("sel-dur");
    if (selDur) selDur.textContent = sel ? `sel ${((sel.toUs - sel.fromUs) / 1e6).toFixed(1)} s` : "";
  }
  function splitSelected() {
    if (!editor.edl || !editor.clock || !editor.selected) return;
    const seg = editor.selected;
    const cutUs = editor.clock.position;
    const endUs = seg.startUs + (seg.toUs - seg.fromUs);
    if (cutUs <= seg.startUs + 1e3 || cutUs >= endUs - 1e3) return;
    const cutSourceUs = seg.fromUs + Math.round(cutUs - seg.startUs);
    const index = editor.edl.segments.indexOf(seg);
    const head = { ...seg, toUs: cutSourceUs };
    const tail = { ...seg, fromUs: cutSourceUs, startUs: cutUs };
    editor.edl.segments.splice(index, 1, head, tail);
    editor.selected = null;
    editor.rebuild(true);
    commitHistory();
  }
  function deleteSelected() {
    if (!editor.edl || !editor.selected) return;
    const index = editor.edl.segments.indexOf(editor.selected);
    if (index >= 0) editor.edl.segments.splice(index, 1);
    editor.selected = null;
    editor.rebuild(true);
    commitHistory();
  }
  function segmentBlock(seg, edl, clock, duration, timeline) {
    const block = document.createElement("div");
    block.className = `block${seg.lane.kind === "audio" ? " audio" : ""}${seg === editor.selected ? " selected" : ""}`;
    const srcLabel = seg.source.kind === "recording" ? `rec ${seg.source.id}` : `clip ${seg.source.shareId}`;
    const durS = ((seg.toUs - seg.fromUs) / 1e6).toFixed(1);
    const label = document.createElement("span");
    label.className = "seg-label";
    label.style.cssText = "position:relative;z-index:2;background:rgba(0,0,0,0.6);color:#e8e8e8;padding:1px 5px;border-radius:4px;font-size:11px;";
    label.textContent = truncateLabel(`${srcLabel} \xB7 ${durS}s`, 22);
    block.appendChild(label);
    const position = () => {
      block.style.left = `${seg.startUs / duration * 100}%`;
      block.style.width = `${(seg.toUs - seg.fromUs) / duration * 100}%`;
    };
    position();
    block.onclick = () => {
      editor.selected = seg;
      for (const b of document.querySelectorAll(".block")) {
        b.classList.remove("selected");
        b.style.boxShadow = "";
      }
      block.classList.add("selected");
      block.style.boxShadow = "0 0 0 2px #4da3ff";
      syncToolButtons(clock);
    };
    const remove = document.createElement("button");
    remove.className = "remove";
    remove.textContent = "\xD7";
    remove.title = "remove segment";
    remove.onpointerdown = (ev) => ev.stopPropagation();
    remove.onclick = (ev) => {
      ev.stopPropagation();
      const index = edl.segments.indexOf(seg);
      if (index >= 0) edl.segments.splice(index, 1);
      if (editor.selected === seg) editor.selected = null;
      editor.rebuild(true);
      commitHistory();
    };
    block.appendChild(remove);
    const apply = () => {
      seg.startUs = Math.max(0, seg.startUs);
      position();
    };
    block.onpointerdown = (ev) => {
      ev.preventDefault();
      const handle = ev.target;
      const mode2 = handle.classList.contains("left") ? "left" : handle.classList.contains("right") ? "right" : "move";
      const startX = ev.clientX;
      const before = { startUs: seg.startUs, fromUs: seg.fromUs, toUs: seg.toUs };
      const pxPerUs = (editor.tracksInner?.clientWidth ?? timeline.clientWidth) / duration;
      const thresholdUs = editor.snapEnabled ? snapThresholdUs(12, pxPerUs) : 0;
      const targets = snapTargets(edl.segments, seg, timelineDurationUs(edl), editor.clock ? editor.clock.position : 0);
      const sourceDur = () => durationsOf(editor.catalog ?? [])[seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.shareId}`];
      const move = (e) => {
        const deltaUs = Math.round((e.clientX - startX) / pxPerUs);
        if (mode2 === "move") {
          seg.startUs = Math.max(0, magnet(before.startUs + deltaUs, targets, thresholdUs));
        } else if (mode2 === "left") {
          const next = Math.max(0, magnet(before.fromUs + deltaUs, targets, thresholdUs));
          seg.startUs = Math.max(0, before.startUs + (next - before.fromUs));
          seg.fromUs = Math.min(next, seg.toUs - 1);
        } else {
          seg.toUs = Math.min(
            Math.max(magnet(before.toUs + deltaUs, targets, thresholdUs), seg.fromUs + 1),
            sourceDur() ?? before.toUs + deltaUs
          );
        }
        apply();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        editor.rebuild(true);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    const leftHandle = document.createElement("span");
    leftHandle.className = "handle left";
    const rightHandle = document.createElement("span");
    rightHandle.className = "handle right";
    block.appendChild(leftHandle);
    block.appendChild(rightHandle);
    const catalogEntry = editor.catalog.find((c) => sameSource(c.source, seg.source));
    if (seg.lane.kind === "audio" && catalogEntry?.media.audio) {
      attachWaveform(block, seg, catalogEntry.media.audio, duration);
    } else if (seg.lane.kind === "video" && catalogEntry) {
      attachThumbnails(block, seg, catalogEntry.media, duration);
      attachSegmentScrub(block, seg, catalogEntry.media);
    }
    return block;
  }
  window.addEventListener("editor-add-source", (ev) => {
    const entry = ev.detail;
    if (!editor.edl || !editor.clock) return;
    const kinds = entry.mediaKind === "mixed" ? ["video", "audio"] : [entry.mediaKind];
    const len = Math.min(entry.durationUs, 5e6);
    for (const laneKind of kinds) {
      if (laneKind === "audio" && !entry.media.audio) continue;
      const used = new Set(
        editor.edl.segments.filter((s) => s.lane.kind === laneKind).map((s) => s.lane.index)
      );
      let index = 0;
      while (used.has(index)) index++;
      if (index >= editor.edl.lanes[laneKind]) editor.edl.lanes[laneKind] = index + 1;
      editor.edl.segments.push({
        lane: { kind: laneKind, index },
        source: entry.source,
        fromUs: 0,
        toUs: len,
        startUs: editor.clock.position
      });
    }
    editor.rebuild(true);
    commitHistory();
  });

  // tools/editor/overlays.ts
  var $2 = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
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
  function wireOverlayUI() {
    if (document.getElementById("btn-overlay")) return;
    const btn = document.createElement("button");
    btn.id = "btn-overlay";
    btn.textContent = "text";
    btn.title = "add a text overlay at the playhead";
    const split = document.getElementById("btn-split");
    split?.before(btn);
    const panel = document.createElement("div");
    panel.id = "overlay-panel";
    panel.className = "overlay-panel";
    panel.hidden = true;
    panel.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:20;background:#16181d;border:1px solid #2a2e37;border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:6px;max-width:640px;color:#e8e8e8;font-family:inherit;font-size:13px;";
    document.body.appendChild(panel);
    if (!document.getElementById("overlay-panel-style")) {
      const style = document.createElement("style");
      style.id = "overlay-panel-style";
      style.textContent = ".overlay-row{display:flex;gap:6px;align-items:center;padding:3px 6px;border-radius:6px;cursor:pointer;}.overlay-row.selected{background:#1c2a3f;outline:1px solid #4da3ff;}.overlay-row input[type=text]{flex:1;}";
      document.head.appendChild(style);
    }
    btn.onclick = () => {
      panel.hidden = !panel.hidden;
      renderPanel();
    };
    window.addEventListener("editor-overlay-selected", () => {
      if (!panel.hidden) renderPanel();
      syncPanelSelection();
    });
  }
  function syncPanelSelection() {
    const overlays = editor.edl?.overlays ?? [];
    for (const row of document.querySelectorAll("#overlay-panel .overlay-row")) {
      const at = Number(row.dataset.overlayIndex);
      const selected = at >= 0 && overlays[at] !== void 0 && overlays[at] === editor.selectedOverlay;
      row.classList.toggle("selected", selected);
      if (selected) row.scrollIntoView({ block: "nearest" });
    }
  }
  function defaultOverlay() {
    const startUs = Math.round(editor.clock?.position ?? 0);
    return { text: "text", startUs, endUs: startUs + 3e6 };
  }
  function renderPanel() {
    const panel = $2("overlay-panel");
    const overlays = editor.edl?.overlays ?? [];
    panel.textContent = "";
    const title = document.createElement("strong");
    title.textContent = "text overlays";
    panel.appendChild(title);
    const add = document.createElement("button");
    add.textContent = "+ add";
    add.onclick = () => {
      if (!editor.edl) return;
      editor.edl.overlays = [...editor.edl.overlays ?? [], defaultOverlay()];
      editor.commit();
      renderPanel();
    };
    panel.appendChild(add);
    overlays.forEach((ov, i) => {
      const row = document.createElement("div");
      row.className = "overlay-row";
      row.dataset.overlayIndex = String(i);
      row.onclick = (ev) => {
        const tag = ev.target.tagName;
        if (tag === "INPUT" || tag === "BUTTON" || tag === "SELECT" || tag === "TEXTAREA") return;
        editor.selectedOverlay = ov;
        window.dispatchEvent(new CustomEvent("editor-overlay-selected"));
      };
      const label = document.createElement("textarea");
      label.value = ov.text;
      label.title = "overlay text (newline = line break)";
      label.rows = Math.min(4, Math.max(1, ov.text.split("\n").length));
      label.onchange = () => {
        ov.text = label.value.replace(/\n+$/, "") || "text";
        label.rows = Math.min(4, Math.max(1, ov.text.split("\n").length));
        editor.commit();
      };
      const remove = document.createElement("button");
      remove.textContent = "\xD7";
      remove.title = "remove overlay";
      remove.onclick = () => {
        editor.edl?.overlays?.splice(i, 1);
        if (editor.selectedOverlay === ov) editor.selectedOverlay = null;
        editor.commit();
        renderPanel();
      };
      const zBtn = (label2, title2, delta) => {
        const btn = document.createElement("button");
        btn.textContent = label2;
        btn.title = title2;
        btn.onclick = () => {
          if (!editor.edl?.overlays) return;
          editor.edl.overlays = moveOverlay(editor.edl.overlays, i, delta);
          editor.commit();
          renderPanel();
        };
        return btn;
      };
      row.append(label, zBtn("\u25B2", "bring forward (draw on top)", 1), zBtn("\u25BC", "send backward", -1), remove);
      panel.appendChild(row);
      const grid = document.createElement("div");
      grid.className = "overlay-grid";
      const num = (name, value, step, apply) => {
        const input = document.createElement("input");
        input.type = "number";
        input.step = step;
        input.value = String(value);
        input.title = name;
        input.onchange = () => {
          const v = Number(input.value);
          if (Number.isFinite(v)) {
            apply(v);
            editor.commit();
          }
        };
        grid.append(input);
        return input;
      };
      num("start s", ov.startUs / 1e6, "0.1", (v) => {
        ov.startUs = Math.max(0, Math.round(v * 1e6));
      });
      num("end s", ov.endUs / 1e6, "0.1", (v) => {
        ov.endUs = Math.max(ov.startUs + 1e3, Math.round(v * 1e6));
      });
      num("x", ov.x ?? 0.5, "0.05", (v) => {
        ov.x = clamp012(v);
      });
      num("y", ov.y ?? 0.9, "0.05", (v) => {
        ov.y = clamp012(v);
      });
      num("size", ov.fontSize ?? 24, "1", (v) => {
        ov.fontSize = Math.max(1, v);
      });
      num("rot", ov.rotation ?? 0, "1", (v) => {
        ov.rotation = v;
      });
      num("alpha", ov.opacity ?? 1, "0.05", (v) => {
        ov.opacity = clamp012(v);
      });
      const color = document.createElement("input");
      color.type = "color";
      color.value = toHex(ov.color ?? "#ffffff");
      color.onchange = () => {
        ov.color = color.value;
        editor.commit();
      };
      grid.appendChild(color);
      const align = document.createElement("select");
      for (const a of ["left", "center", "right"]) {
        const opt = document.createElement("option");
        opt.value = a;
        opt.textContent = a;
        align.appendChild(opt);
      }
      align.value = ov.align ?? "center";
      align.onchange = () => {
        ov.align = align.value;
        editor.commit();
      };
      grid.appendChild(align);
      const font = document.createElement("select");
      for (const key of ["sans", "serif", "mono"]) {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = key;
        font.appendChild(opt);
      }
      font.value = ov.font ?? "sans";
      font.title = "font family";
      font.onchange = () => {
        ov.font = font.value;
        editor.rebuild(true);
        editor.commit();
      };
      grid.appendChild(font);
      const wrap = document.createElement("input");
      wrap.type = "checkbox";
      wrap.checked = ov.maxWidth !== void 0;
      wrap.title = "wrap text at the width below (viewport fraction)";
      wrap.onchange = () => {
        ov.maxWidth = wrap.checked ? Math.max(0.05, Math.min(1, Number(widthInput?.value ?? 0.5) || 0.5)) : void 0;
        editor.rebuild(true);
        editor.commit();
        renderPanel();
      };
      grid.appendChild(wrap);
      let widthInput = null;
      widthInput = document.createElement("input");
      widthInput.type = "number";
      widthInput.step = "0.05";
      widthInput.value = String(ov.maxWidth ?? 0.5);
      widthInput.title = "wrap width (viewport fraction 0.05\u20131)";
      widthInput.style.width = "56px";
      widthInput.onchange = () => {
        const v = Number(widthInput.value);
        if (Number.isFinite(v) && wrap.checked) {
          ov.maxWidth = Math.max(0.05, Math.min(1, v));
          editor.rebuild(true);
          editor.commit();
        }
      };
      grid.appendChild(widthInput);
      panel.appendChild(grid);
    });
  }
  function clamp012(n) {
    return Math.max(0, Math.min(1, n));
  }
  function toHex(color) {
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    if (/^#[0-9a-f]{3}$/i.test(color)) {
      return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
    }
    return "#ffffff";
  }

  // tools/editor/overlay-snap.ts
  var SNAP_THRESHOLD_PX = 8;
  var guides = { x: [], y: [] };
  function boundsAt(ov, width, height, us) {
    const b = overlayBounds(ov, width, height, us, measureText);
    if (b === null) return null;
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }
  function beginOverlaySnap(width, height, us) {
    guides = { x: [], y: [] };
    const sel = editor.selectedOverlay;
    if (!sel || !editor.edl) return;
    void width;
    void height;
    void us;
  }
  function applyOverlaySnap(sel, proposedX, proposedY, width, height, us) {
    guides = { x: [], y: [] };
    if (!editor.edl) return { x: proposedX, y: proposedY };
    const hypothetical = { ...sel, x: proposedX, y: proposedY };
    const box = boundsAt(hypothetical, width, height, us);
    if (!box) return { x: proposedX, y: proposedY };
    const others = [];
    for (const ov of editor.edl.overlays ?? []) {
      if (ov === sel) continue;
      if (us < ov.startUs || us >= ov.endUs) continue;
      const peer = boundsAt(ov, width, height, us);
      if (peer) others.push(peer);
    }
    const snapped = snapOverlayPosition(
      { x: proposedX * width, y: proposedY * height },
      box,
      others,
      width,
      height,
      SNAP_THRESHOLD_PX
    );
    guides = snapped.guides;
    return { x: snapped.x / width, y: snapped.y / height };
  }
  function clearOverlaySnap() {
    guides = { x: [], y: [] };
  }
  function drawSnapGuides(ctx, height, width) {
    if (guides.x.length === 0 && guides.y.length === 0) return;
    ctx.save();
    ctx.strokeStyle = "#ff6b5e";
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (const x of guides.x) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, height);
    }
    for (const y of guides.y) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(width, y + 0.5);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // tools/editor/overlay-handles.ts
  var $3 = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  var HANDLE_GRAB_PX = 10;
  var ROTATE_ARM_PX = 26;
  var wired = false;
  var mode = null;
  var start = { px: 0, py: 0, x: 0, y: 0, rotation: 0, fontPx: 0, dist: 1 };
  function canvasPoint(ev, canvas) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) / rect.width * canvas.width,
      y: (ev.clientY - rect.top) / rect.height * canvas.height
    };
  }
  function handlePoints(b) {
    const rad = b.rotation * Math.PI / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const local = (u, v) => ({
      x: b.anchorX + u * cos - v * sin,
      y: b.anchorY + u * sin + v * cos
    });
    return {
      rotate: local(b.left - b.anchorX + b.width + ROTATE_ARM_PX, 0),
      size: local(b.left - b.anchorX + b.width, b.top - b.anchorY + b.height)
    };
  }
  function selectedOverlayHandles() {
    const sel = editor.selectedOverlay;
    if (!sel || !editor.ctx) return null;
    const b = overlayBounds(sel, editor.ctx.canvas.width, editor.ctx.canvas.height, currentUs(), measureText);
    return b ? handlePoints(b) : null;
  }
  function deselectOverlay() {
    editor.selectedOverlay = null;
    window.dispatchEvent(new CustomEvent("editor-overlay-selected"));
  }
  function selectOverlay(ov) {
    editor.selectedOverlay = ov;
    window.dispatchEvent(new CustomEvent("editor-overlay-selected"));
  }
  function wireOverlayHandles() {
    const canvas = $3("stage");
    if (wired) return;
    wired = true;
    canvas.addEventListener("pointerdown", (ev) => {
      if (!editor.edl) return;
      const pt = canvasPoint(ev, canvas);
      const sel = editor.selectedOverlay;
      if (sel) {
        const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
        if (b) {
          const { rotate, size } = handlePoints(b);
          const near = (p) => Math.hypot(pt.x - p.x, pt.y - p.y) <= HANDLE_GRAB_PX;
          if (near(rotate) || near(size)) {
            mode = near(rotate) ? "rotate" : "size";
            start = {
              px: pt.x,
              py: pt.y,
              x: sel.x ?? 0.5,
              y: sel.y ?? 0.9,
              rotation: sel.rotation ?? 0,
              fontPx: sel.fontSize ?? 24,
              dist: Math.max(1, Math.hypot(pt.x - b.anchorX, pt.y - b.anchorY))
            };
            try {
              canvas.setPointerCapture(ev.pointerId);
            } catch {
            }
            ev.preventDefault();
            return;
          }
        }
      }
      const hit = overlayHitTest(editor.edl.overlays ?? [], pt.x, pt.y, canvas.width, canvas.height, currentUs(), measureText);
      if (hit) {
        selectOverlay(hit);
        mode = "move";
        start = {
          px: pt.x,
          py: pt.y,
          x: hit.x ?? 0.5,
          y: hit.y ?? 0.9,
          rotation: hit.rotation ?? 0,
          fontPx: hit.fontSize ?? 24,
          dist: 1
        };
        try {
          canvas.setPointerCapture(ev.pointerId);
        } catch {
        }
        ev.preventDefault();
      } else if (editor.selectedOverlay) {
        deselectOverlay();
      }
      if (mode === "move") beginOverlaySnap(canvas.width, canvas.height, currentUs());
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (mode === null) return;
      const sel = editor.selectedOverlay;
      if (!sel) return;
      const pt = canvasPoint(ev, canvas);
      if (mode === "move") {
        const proposed = {
          x: clamp013(start.x + (pt.x - start.px) / canvas.width),
          y: clamp013(start.y + (pt.y - start.py) / canvas.height)
        };
        const snapped = applyOverlaySnap(sel, proposed.x, proposed.y, canvas.width, canvas.height, currentUs());
        sel.x = clamp013(snapped.x);
        sel.y = clamp013(snapped.y);
      } else if (mode === "rotate") {
        const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
        if (!b) return;
        const angleNow = Math.atan2(pt.y - b.anchorY, pt.x - b.anchorX);
        const angleStart = Math.atan2(start.py - b.anchorY, start.px - b.anchorX);
        sel.rotation = start.rotation + (angleNow - angleStart) * 180 / Math.PI;
      } else if (mode === "size") {
        const b = overlayBounds(sel, canvas.width, canvas.height, currentUs(), measureText);
        if (!b) return;
        const dist = Math.hypot(pt.x - b.anchorX, pt.y - b.anchorY);
        const scale = canvas.height / 360;
        sel.fontSize = Math.max(4, start.fontPx * dist / start.dist / scale);
      }
      ev.preventDefault();
    });
    const endDrag = () => {
      if (mode !== null) {
        mode = null;
        clearOverlaySnap();
        commitHistory();
        window.dispatchEvent(new CustomEvent("editor-overlay-selected"));
      }
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    window.addEventListener("keydown", (ev) => {
      const t = ev.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (ev.key === "Escape" && editor.selectedOverlay) {
        deselectOverlay();
      } else if ((ev.key === "Delete" || ev.key === "Backspace") && editor.selectedOverlay && !editor.selected) {
        const overlays = editor.edl?.overlays;
        if (!overlays) return;
        const at = overlays.indexOf(editor.selectedOverlay);
        if (at >= 0) {
          overlays.splice(at, 1);
          deselectOverlay();
          editor.rebuild(true);
          commitHistory();
        }
        ev.preventDefault();
      }
    });
  }
  function drawOverlayHandles(ctx, width, height, us) {
    const sel = editor.selectedOverlay;
    if (!sel) return;
    const b = overlayBounds(sel, width, height, us, measureText);
    if (b === null) return;
    const { rotate, size } = handlePoints(b);
    ctx.save();
    ctx.translate(b.anchorX, b.anchorY);
    ctx.rotate(b.rotation * Math.PI / 180);
    ctx.strokeStyle = "#4da3ff";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(b.left - b.anchorX, b.top - b.anchorY, b.width, b.height);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(b.left - b.anchorX + b.width, 0);
    ctx.lineTo(rotate.x - b.anchorX, rotate.y - b.anchorY);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rotate.x - b.anchorX, rotate.y - b.anchorY, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#4da3ff";
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#4da3ff";
    ctx.fillRect(size.x - b.anchorX - 4, size.y - b.anchorY - 4, 8, 8);
    ctx.strokeRect(size.x - b.anchorX - 4, size.y - b.anchorY - 4, 8, 8);
    ctx.restore();
    drawSnapGuides(ctx, height, width);
  }
  function currentUs() {
    return editor.clock ? editor.clock.position : 0;
  }
  function clamp013(n) {
    return Math.max(0, Math.min(1, n));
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

  // tools/editor/preview.ts
  var $4 = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  function startFrameLoop() {
    const frame = () => {
      if (editor.clock && editor.director && editor.ctx && editor.edl) {
        const us = editor.clock.tick(performance.now());
        editor.ctx.fillStyle = "#000";
        editor.ctx.fillRect(0, 0, editor.ctx.canvas.width, editor.ctx.canvas.height);
        const rects = paintRects(editor.edl, 640, 360);
        for (const player of editor.director.tick(us)) {
          const laneIndex = player.segment.lane.kind === "video" ? player.segment.lane.index : -1;
          if (laneIndex >= 0 && rects[laneIndex]) {
            player.paint(editor.ctx, rects[laneIndex], fadeAlpha(player.segment, us) * crossfadeAlpha(player.segment, us));
          }
        }
        drawOverlays(editor.ctx, editor.ctx.canvas.width, editor.ctx.canvas.height, us);
        drawOverlayHandles(editor.ctx, editor.ctx.canvas.width, editor.ctx.canvas.height, us);
        drawMeters(us);
        $4("pos").textContent = `${(us / 1e6).toFixed(1)} / ${(editor.clock.duration / 1e6).toFixed(1)} s`;
        const playhead = document.getElementById("playhead");
        if (playhead) {
          playhead.style.left = `${us / Math.max(1, editor.clock.duration) * 100}%`;
        }
        const splitBtn = document.getElementById("btn-split");
        if (splitBtn && editor.selected) {
          const endUs = editor.selected.startUs + (editor.selected.toUs - editor.selected.fromUs);
          splitBtn.disabled = !(us > editor.selected.startUs + 1e3 && us < endUs - 1e3);
        }
      }
    };
    if (editor.pump !== null) clearInterval(editor.pump);
    editor.pump = setInterval(frame, 33);
  }

  // tools/editor/export.ts
  var $5 = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  function status(text) {
    $5("status").textContent = text;
  }
  function editIdVal() {
    return Number(window.location.pathname.split("/")[2]);
  }
  async function buildExport(onStatus) {
    if (!editor.edl || !editor.catalog) throw new Error("nothing to export");
    const edl = editor.edl;
    const catalog = editor.catalog;
    const fps = 30;
    const width = 640;
    const height = 360;
    const plan = renderPlan(edl, fps);
    const mediaOf = (source) => {
      const entry = catalog.find((c) => sameSource(c.source, source));
      return entry ? entry.media : null;
    };
    const decodeCache = /* @__PURE__ */ new Map();
    const layer = async (source, sourceUs) => {
      const media = mediaOf(source);
      if (!media) return false;
      let cache2 = decodeCache.get(sourceKeyOf(source));
      if (!cache2) {
        const header2 = media.decoder.getHeader();
        const off = new OffscreenCanvas(header2?.width ?? 160, header2?.height ?? 120);
        cache2 = {
          off,
          octx: off.getContext("2d"),
          decodedIndex: -1
        };
        decodeCache.set(sourceKeyOf(source), cache2);
      }
      const stats = media.decoder.getFileStats();
      if (!stats) return false;
      let lo = 0;
      let hi = stats.chunks.length - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = lo + hi >> 1;
        if (stats.chunks[mid].timestamp <= sourceUs) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (cache2.decodedIndex === best) return true;
      const frame = await media.decoder.decodeFrame(best);
      if (!frame) return false;
      cache2.octx.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), cache2.off.width, cache2.off.height), 0, 0);
      cache2.decodedIndex = best;
      return true;
    };
    const rects = paintRects(edl, width, height);
    const comp = new OffscreenCanvas(width, height);
    const cctx = comp.getContext("2d");
    const enc = new QovEncoder(width, height, fps, 1, 4, 16, true, 60, void 0, 1, 48e3, false, false);
    enc.writeHeader();
    const header = enc.headerBytes();
    const chunks = [];
    enc.onChunk = (chunk) => chunks.push(chunk.slice());
    for (let i = 0; i < plan.length; i++) {
      const frame = plan[i];
      cctx.fillStyle = "#000";
      cctx.fillRect(0, 0, width, height);
      for (const layerDef of frame.layers) {
        if (await layer(layerDef.segment.source, layerDef.sourceUs)) {
          const cache2 = decodeCache.get(sourceKeyOf(layerDef.segment.source));
          const rect = rects[layerDef.segment.lane.index];
          cctx.globalAlpha = layerDef.alpha;
          cctx.drawImage(cache2.off, rect.x, rect.y, rect.width, rect.height);
          cctx.globalAlpha = 1;
        }
      }
      drawOverlays(cctx, width, height, frame.us);
      const pixels = cctx.getImageData(0, 0, width, height).data;
      const px = new Uint8ClampedArray(pixels);
      if (i % 30 === 0) enc.encodeKeyframe(px, frame.us);
      else enc.encodePFrame(px, frame.us);
      if (i % 15 === 0) {
        onStatus?.(`rendering ${i}/${plan.length} frames\u2026`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const rate = 48e3;
    const durationUs = edl.segments.reduce(
      (max, seg) => Math.max(max, seg.startUs + (seg.toUs - seg.fromUs)),
      0
    );
    const totalSamples = Math.ceil(durationUs / 1e6 * rate);
    if (totalSamples > 0) {
      const mix = new Float32Array(totalSamples);
      for (const seg of edl.segments) {
        if (seg.lane.kind !== "audio") continue;
        const media = mediaOf(seg.source);
        if (!media?.audio) continue;
        const src = media.audio;
        for (let out = Math.round(seg.startUs / 1e6 * rate); out < Math.round((seg.startUs + (seg.toUs - seg.fromUs)) / 1e6 * rate); out++) {
          const us = seg.startUs + (out - Math.round(seg.startUs / 1e6 * rate)) / rate * 1e6;
          const srcRel = (us - seg.startUs + seg.fromUs) / 1e6 * src.rate;
          const idx = Math.floor(srcRel);
          if (idx < 0 || idx + 1 >= src.samples.length) continue;
          const frac = srcRel - idx;
          const sample = src.samples[idx] * (1 - frac) + src.samples[idx + 1] * frac;
          if (out >= 0 && out < mix.length) {
            mix[out] += sample * segmentAudioParams(seg, us).gain * crossfadeAlpha(seg, us);
          }
        }
      }
      const windowSamples = 8192;
      for (let off = 0; off < mix.length; off += windowSamples) {
        enc.encodeAudio(mix.subarray(off, Math.min(off + windowSamples, mix.length)), Math.round(off / rate * 1e6));
      }
    }
    const total = header.length + chunks.reduce((n, c) => n + c.length, 0) + QOV_END_MARKER.length;
    const file = new Uint8Array(total);
    file.set(header, 0);
    let at = header.length;
    for (const chunk of chunks) {
      file.set(chunk, at);
      at += chunk.length;
    }
    file.set(QOV_END_MARKER, at);
    return file;
  }
  async function runExport() {
    const btn = document.getElementById("btn-export");
    if (btn) btn.disabled = true;
    try {
      const file = await buildExport((text) => status(text));
      const blob = new Blob([file], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `edit-${editIdVal()}.qov`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2e3);
      status(`exported ${(file.length / 1024).toFixed(0)} kB`);
    } catch (e) {
      status(`export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // tools/editor/share.ts
  var lastShareLink = null;
  function lastLink() {
    return lastShareLink;
  }
  function wireShareButton(editId, token) {
    const button = document.getElementById("btn-share");
    if (!button) return;
    const status3 = document.getElementById("status");
    button.onclick = () => {
      void (async () => {
        if (status3) status3.textContent = "minting share link\u2026";
        try {
          const minted = await mintEditShare({ baseUrl: "", token, editId });
          if (!minted.ok) {
            if (status3) status3.textContent = minted.status === 403 ? "sharing is for the edit\u2019s owner or an account admin" : `share failed: HTTP ${minted.status}`;
            return;
          }
          lastShareLink = editShareUrl(location.origin, minted.share);
          if (status3) status3.textContent = `share link copied \u2014 ${lastShareLink}`;
          try {
            await navigator.clipboard.writeText(lastShareLink);
          } catch {
          }
        } catch (e) {
          if (status3) status3.textContent = `share failed: ${e instanceof Error ? e.message : String(e)}`;
        }
      })();
    };
  }

  // tools/editor/page.ts
  var $6 = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing #${id}`);
    return el;
  };
  function status2(text) {
    $6("status").textContent = text;
  }
  function undo() {
    if (!editor.history || !editor.edl) return;
    const prev = editor.history.undo();
    if (prev === null) return;
    editor.edl = JSON.parse(prev);
    editor.selected = null;
    editor.rebuild(true);
    syncHistoryButtons();
  }
  function redo() {
    if (!editor.history || !editor.edl) return;
    const next = editor.history.redo();
    if (next === null) return;
    editor.edl = JSON.parse(next);
    editor.selected = null;
    editor.rebuild(true);
    syncHistoryButtons();
  }
  async function main() {
    const token = readSession();
    const editId = Number(window.location.pathname.split("/")[2]);
    if (!Number.isInteger(editId)) throw new Error("bad edit id");
    const response = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`);
    if (!response.ok) throw new Error(`edit load failed: HTTP ${response.status}`);
    const edit = await response.json();
    const edl = JSON.parse(edit.edl);
    $6("edit-title").textContent = `${edit.title} \xB7 ${edit.room}`;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const connection = new SfuConnection({ url: `${proto}://${location.host}/ws`, room: edit.room, name: "", token });
    await connection.connect();
    const recordings = new RecordingListCollector();
    const sessions = new SessionListCollector();
    connection.events.add((ev) => {
      recordings.push(ev);
      sessions.push(ev);
    });
    connection.send(`RECORDINGS room=${encodeURIComponent(edit.room)}`);
    connection.send(`SESSIONS room=${encodeURIComponent(edit.room)}`);
    await waitUntil(() => recordings.done() && sessions.done(), 5e3);
    editor.history = new HistoryStack(JSON.stringify(edl));
    syncHistoryButtons();
    const catalog = editor.catalog;
    const clampToProbed = () => {
      const durations = durationsOf(catalog);
      for (const seg of edl.segments) {
        const key = seg.source.kind === "recording" ? `recording:${seg.source.id}` : `clip:${seg.source.kind === "clip" ? seg.source.shareId : ""}`;
        const duration = durations[key];
        if (duration !== void 0 && seg.toUs > duration) seg.toUs = Math.max(1, duration);
      }
      const problems = validateEdl(edl, durations);
      if (problems.length > 0) status2(`EDL warnings: ${problems.join("; ")}`);
    };
    clampToProbed();
    const clock = new EditPlaybackClock(edl);
    const stage = $6("stage");
    const ctx = stage.getContext("2d");
    const audioCtx = new AudioContext({ sampleRate: 48e3 });
    const audioBus = audioCtx.createGain();
    audioBus.connect(audioCtx.destination);
    const director = new EditPlaybackDirector(edl, (segment) => {
      const catalogSource = catalog.find((c) => sameSource(c.source, segment.source));
      if (!catalogSource) return null;
      if (segment.lane.kind === "audio") {
        if (!catalogSource.media.audio) return null;
        return new SegmentAudioPlayer(segment, catalogSource.media.audio, audioCtx, audioBus);
      }
      return new SegmentVideoPlayer(segment, catalogSource.media);
    });
    renderTimeline(edl, catalog, clock, director, ctx, audioCtx);
    wireTransport();
    wireOverlayUI();
    wireOverlayHandles();
    wireMeters();
    wireSave(edl, token, editId);
    wireShareButton(editId, token);
    status2("probing sources\u2026");
    for (const row of recordings.rows()) {
      if (row.state !== "completed") continue;
      try {
        const media = await SourceMedia.open(`/recordings/${row.rec}`, token);
        catalog.push({
          source: { kind: "recording", id: row.rec },
          label: `${row.publisher} \xB7 rec ${row.rec}`,
          media,
          mediaKind: media.mediaKind,
          durationUs: media.durationUs
        });
      } catch {
        status2(`skipped rec ${row.rec} (probe failed)`);
      }
    }
    for (const row of recordings.rows()) {
      if (row.state !== "completed") continue;
      const listed = await listClips({ baseUrl: "", recordingId: row.rec, token });
      if (!listed.ok) continue;
      for (const clip of listed.clips) {
        try {
          const media = await SourceMedia.open(`/clips/${clip.shareId}/bytes`, token);
          catalog.push({
            source: { kind: "clip", shareId: clip.shareId },
            label: `clip \xB7 ${clip.uploader ?? "unknown"}`,
            media,
            mediaKind: media.mediaKind,
            durationUs: media.durationUs
          });
        } catch {
          status2(`skipped clip ${clip.shareId} (probe failed)`);
        }
      }
    }
    renderSources(catalog);
    clampToProbed();
    editor.rebuild(true);
    status2(catalog.length === 0 ? "no completed sources in this room yet" : "ready");
  }
  function renderSources(catalog) {
    const list = $6("source-list");
    list.textContent = "";
    if (catalog.length === 0) {
      const li = document.createElement("li");
      li.textContent = "no completed sources yet";
      list.appendChild(li);
      return;
    }
    for (const entry of catalog) {
      const li = document.createElement("li");
      li.tabIndex = 0;
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = entry.label;
      const meta = document.createElement("span");
      meta.className = "meta";
      const chip = document.createElement("span");
      chip.className = `chip${entry.mediaKind === "audio" ? " audio" : ""}${entry.mediaKind === "mixed" ? " mixed" : ""}`;
      chip.textContent = entry.mediaKind;
      const dur = document.createElement("span");
      dur.textContent = `${(entry.durationUs / 1e6).toFixed(1)} s`;
      meta.append(chip, dur);
      const hint = document.createElement("span");
      hint.className = "hint";
      hint.textContent = "click to add to the timeline";
      li.append(name, meta, hint);
      const add = () => {
        window.dispatchEvent(new CustomEvent("editor-add-source", { detail: entry }));
      };
      li.onclick = add;
      li.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") add();
      };
      list.appendChild(li);
    }
  }
  function rebuildPlayback(redrawOnly = false) {
    if (!editor.edl || !editor.catalog || !editor.ctx || !editor.audioCtx || !editor.clock) return;
    const wasPlaying = editor.clock.playing;
    const position = editor.clock.position;
    editor.director?.dispose();
    const director = new EditPlaybackDirector(editor.edl, (segment) => {
      const catalogSource = editor.catalog.find((c) => sameSource(c.source, segment.source));
      if (!catalogSource) return null;
      if (segment.lane.kind === "audio") {
        if (!catalogSource.media.audio) return null;
        return new SegmentAudioPlayer(segment, catalogSource.media.audio, editor.audioCtx, editor.audioCtx.destination);
      }
      return new SegmentVideoPlayer(segment, catalogSource.media);
    });
    editor.director = director;
    const clock = new EditPlaybackClock(editor.edl);
    clock.seek(Math.min(position, clock.duration));
    if (wasPlaying && !redrawOnly) clock.play();
    editor.clock = clock;
    renderTimeline(editor.edl, editor.catalog, clock, director, editor.ctx, editor.audioCtx);
  }
  editor.rebuild = rebuildPlayback;
  editor.commit = commitHistory;
  function wireTransport() {
    startFrameLoop();
    const dockDur = document.getElementById("dock-dur");
    if (dockDur && !document.getElementById("sel-dur")) {
      const selDur = document.createElement("span");
      selDur.id = "sel-dur";
      selDur.style.cssText = "margin-left:10px;color:#8a93a3;";
      dockDur.after(selDur);
    }
    $6("btn-play").onclick = () => {
      void editor.audioCtx?.resume();
      editor.clock?.play();
    };
    $6("btn-stop").onclick = () => {
      editor.clock?.pause();
      editor.clock?.seek(editor.clock.position);
    };
    $6("btn-split").onclick = () => splitSelected();
    $6("btn-delete").onclick = () => deleteSelected();
    const snapBtn = $6("btn-snap");
    snapBtn.onclick = () => {
      editor.snapEnabled = !editor.snapEnabled;
      snapBtn.classList.toggle("active", editor.snapEnabled);
    };
    syncToolButtons(editor.clock);
    const timelineEl = $6("timeline");
    const scrubTo = (ev) => {
      if (!editor.clock || !editor.tracksInner) return;
      const rect = editor.tracksInner.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
      editor.clock.seek(Math.round(frac * editor.clock.duration));
    };
    timelineEl.onpointerdown = (ev) => {
      if (ev.target.closest(".block")) return;
      ev.preventDefault();
      try {
        timelineEl.setPointerCapture(ev.pointerId);
      } catch {
      }
      scrubTo(ev);
      const move = (e) => scrubTo(e);
      const up = () => {
        timelineEl.removeEventListener("pointermove", move);
        timelineEl.removeEventListener("pointerup", up);
      };
      timelineEl.addEventListener("pointermove", move);
      timelineEl.addEventListener("pointerup", up);
    };
    window.addEventListener("keydown", (ev) => {
      const t = ev.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!editor.clock) return;
      switch (ev.key) {
        case " ":
          ev.preventDefault();
          if (editor.clock.playing) editor.clock.pause();
          else editor.clock.play();
          break;
        case "s":
        case "S":
          splitSelected();
          break;
        case "Delete":
        case "Backspace":
          deleteSelected();
          break;
        case "ArrowLeft":
          ev.preventDefault();
          editor.clock.seek(editor.clock.position - 33e3);
          break;
        case "ArrowRight":
          ev.preventDefault();
          editor.clock.seek(editor.clock.position + 33e3);
          break;
        case "Home":
          editor.clock.seek(0);
          break;
        case "z":
        case "Z":
          if (ev.ctrlKey || ev.metaKey) {
            ev.preventDefault();
            if (ev.shiftKey) redo();
            else undo();
          }
          break;
        case "y":
        case "Y":
          if (ev.ctrlKey || ev.metaKey) {
            ev.preventDefault();
            redo();
          }
          break;
      }
    });
    const insIn = document.getElementById("ins-fadein");
    const insOut = document.getElementById("ins-fadeout");
    const insX = document.getElementById("ins-xfade");
    const insGain = document.getElementById("ins-gain");
    const insPan = document.getElementById("ins-pan");
    const populate = () => {
      const sel = editor.selected;
      const set = (el, us) => {
        if (el) el.value = us === void 0 ? "" : String(Math.round(us / 1e3));
      };
      set(insIn, sel?.fadeInUs);
      set(insOut, sel?.fadeOutUs);
      set(insX, sel?.transition?.us);
      if (insGain) insGain.value = sel?.gain === void 0 ? "" : String(sel.gain);
      if (insPan) insPan.value = sel?.pan === void 0 ? "" : String(sel.pan);
    };
    const bind = (el, apply) => {
      if (!el) return;
      el.addEventListener("change", () => {
        if (!editor.selected) {
          el.value = "";
          return;
        }
        const ms = Number(el.value);
        if (!Number.isFinite(ms) || ms <= 0) {
          apply(0);
        } else {
          apply(Math.round(ms * 1e3));
        }
        editor.rebuild(true);
        commitHistory();
      });
    };
    bind(insIn, (us) => {
      if (editor.selected) editor.selected.fadeInUs = us || void 0;
    });
    bind(insOut, (us) => {
      if (editor.selected) editor.selected.fadeOutUs = us || void 0;
    });
    bind(insX, (us) => {
      if (!editor.selected) return;
      editor.selected.transition = us > 0 ? { kind: "crossfade", us } : void 0;
    });
    const bindScalar = (el, lo, hi, apply) => {
      if (!el) return;
      el.addEventListener("change", () => {
        if (!editor.selected) {
          el.value = "";
          return;
        }
        const raw = el.value.trim();
        if (raw === "") {
          apply(void 0);
        } else {
          const v = Number(raw);
          apply(Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : void 0);
        }
        editor.rebuild(true);
        commitHistory();
      });
    };
    bindScalar(insGain, 0, 2, (v) => {
      if (editor.selected) editor.selected.gain = v;
    });
    bindScalar(insPan, -1, 1, (v) => {
      if (editor.selected) editor.selected.pan = v;
    });
    const inspectorTick = setInterval(populate, 250);
    $6("btn-undo").onclick = () => undo();
    $6("btn-redo").onclick = () => redo();
    $6("btn-zoom-in").onclick = () => setZoom(editor.zoomIndex + 1);
    $6("btn-zoom-out").onclick = () => setZoom(editor.zoomIndex - 1);
    $6("btn-zoom-fit").onclick = () => setZoom(0);
    syncHistoryButtons();
    $6("btn-export").onclick = () => void runExport();
  }
  function wireSave(edl, token, editId) {
    $6("btn-save").onclick = async () => {
      status2("saving\u2026");
      try {
        const res = await fetch(`/edits/${editId}?token=${encodeURIComponent(token)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(edl)
        });
        status2(res.ok ? "saved" : `save failed: HTTP ${res.status}`);
      } catch (e) {
        status2(`save failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    };
  }
  window.__qordEditor = {
    get edl() {
      return editor.edl;
    },
    get clock() {
      return editor.clock;
    },
    get snapEnabled() {
      return editor.snapEnabled;
    },
    get selected() {
      return editor.selected;
    },
    get selectedOverlay() {
      return editor.selectedOverlay;
    },
    get shareLink() {
      return lastLink();
    },
    overlayHandles() {
      return selectedOverlayHandles();
    },
    rebuild(redrawOnly) {
      editor.rebuild(redrawOnly);
    },
    // editor-share-mix_20261001 phase 4: live audio chains + in-place export
    // rendering (no download) for the audio-param pass and gates.
    audioChain() {
      return (editor.director?.active ?? []).filter((p) => "chain" in p).map((p) => p.chain);
    },
    commit() {
      editor.commit();
    },
    overlayBoundsOf(ov) {
      if (!editor.ctx) return null;
      return overlayBounds(ov, editor.ctx.canvas.width, editor.ctx.canvas.height, editor.clock?.position ?? 0, measureText);
    },
    exportBytes() {
      return buildExport((text) => status2(text));
    },
    select(seg) {
      editor.selected = seg;
      syncToolButtons(editor.clock);
    }
  };
  main().catch((e) => {
    const box = document.createElement("div");
    box.className = "error";
    box.textContent = `editor failed: ${e instanceof Error ? e.message : String(e)}`;
    document.body.appendChild(box);
  });
})();
