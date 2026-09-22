"use strict";

// src/line.ts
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
      return parsed.verb === "JOINED" ? { kind: "joined", name, user, discrim } : { kind: "left", name, user, discrim };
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
    default:
      return { kind: "unknown", line };
  }
}
function decodeArg(value) {
  return decodeURIComponent(value);
}

// src/auth.ts
var AuthError = class extends Error {
};
var SessionKeys = {
  session: "qord.session",
  name: "qord.name"
};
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

// test/auth.test.ts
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
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map)
  };
}
function scriptedFactory(linesPerSocket) {
  const sockets = [];
  const factory = async () => {
    let lineHandler = null;
    const socket = {
      sent: [],
      send(line) {
        socket.sent.push(line);
        const next = linesPerSocket[sockets.indexOf(socket)]?.shift();
        if (next !== void 0) lineHandler?.(next);
      },
      onLine(handler) {
        lineHandler = handler;
      },
      onError() {
      },
      close() {
      },
      serverLine(line) {
        lineHandler?.(line);
      }
    };
    sockets.push(socket);
    return Promise.resolve(socket);
  };
  return { factory, sockets };
}
async function main() {
  console.log("@qord/protocol auth-flow tests");
  {
    const store = memoryStore();
    const { factory, sockets } = scriptedFactory([[
      "CLAIMED user=1 name=rene discrim=1234 role=member session=ses_abc"
    ]]);
    const flow = new AuthFlow(store, factory, "ws://test/ws");
    const identity = await flow.claim("inv_abc", "rene", "general", "1234");
    check(identity.user === 1 && identity.name === "rene" && identity.discrim === "1234" && identity.role === "member" && identity.session === "ses_abc", "claim returns identity");
    check(store.dump()["qord.session"] === "ses_abc", "claim persists session token");
    check(store.dump()["qord.name"] === "rene", "claim persists display name");
    check(
      sockets[0].sent[0] === "CLAIM invite=inv_abc name=rene room=general discrim=1234",
      "claim sends the exact wire line"
    );
  }
  {
    const { factory, sockets } = scriptedFactory([[
      "CLAIMED user=2 name=rene%20jr discrim=4321 role=member session=ses_x"
    ]]);
    const flow = new AuthFlow(memoryStore(), factory, "ws://test/ws");
    const identity = await flow.claim("inv_x", "rene jr", "gaming");
    check(
      identity.name === "rene jr" && sockets[0].sent[0] === "CLAIM invite=inv_x name=rene%20jr room=gaming",
      "claim escapes the display name, omitted discrim allowed"
    );
  }
  {
    const store = memoryStore();
    const { factory } = scriptedFactory([["ERR reason=discriminator%20taken"]]);
    const flow = new AuthFlow(store, factory, "ws://test/ws");
    let error = null;
    try {
      await flow.claim("inv_x", "rene", "general", "0001");
    } catch (e) {
      error = e;
    }
    check(
      error instanceof AuthError && error.message === "discriminator taken",
      "claim ERR surfaces the server reason"
    );
    check(Object.keys(store.dump()).length === 0, "failed claim persists nothing");
  }
  {
    const store = memoryStore();
    const flow = new AuthFlow(store, scriptedFactory([]).factory, "ws://test/ws");
    check(flow.storedSession() === null, "no session initially");
    store.set("qord.session", "ses_keep");
    check(flow.storedSession() === "ses_keep", "stored session visible");
    flow.logout();
    check(flow.storedSession() === null, "logout clears the session");
  }
  check(
    Verbs.claim("inv_a", "b", "c", "0002").startsWith("CLAIM invite=inv_a "),
    "claim verb grammar shared with the protocol builders"
  );
  console.log(failures === 0 ? "AUTH-FLOW TESTS GREEN" : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}
void main().then((code) => process.exit(code));
