/**
 * Control-line grammar — the TS mirror of server/Qord.Sfu/Protocol/ControlLine.
 * Text lines, UTF-8, '\n'-terminated on the wire; verb first, then
 * space-separated positional args and k=v args (qov-streaming-spec §2.2,
 * handoff §2). Free-text k=v values are URI-escaped (encodeURIComponent),
 * mirroring Uri.EscapeDataString on the server.
 */

export class ControlLineFormatError extends Error {}

export interface ControlLine {
  verb: string;
  positional: string[];
  args: Record<string, string>;
}

export function parseControlLine(text: string): ControlLine {
  const tokens = text.split(' ').filter((t) => t.length > 0);
  if (tokens.length === 0) throw new ControlLineFormatError('empty control line');

  const verb = tokens[0]!;
  if (!isVerbToken(verb)) throw new ControlLineFormatError(`invalid verb token '${verb}'`);

  const positional: string[] = [];
  const args: Record<string, string> = {};
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    const eq = token.indexOf('=');
    if (eq < 0) {
      positional.push(token);
      continue;
    }
    const key = token.slice(0, eq);
    const value = token.slice(eq + 1);
    // An EMPTY VALUE is legal wire data — the moderation tombstone replay
    // sends `text=` with the row's text cleared (moderation-core_20260929).
    // Empty KEYS and duplicate keys stay malformed.
    if (key.length === 0) throw new ControlLineFormatError(`empty k=v key in '${token}'`);
    if (key in args) throw new ControlLineFormatError(`duplicate key '${key}'`);
    args[key] = value;
  }
  return { verb, positional, args };
}

function isVerbToken(token: string): boolean {
  return /^[A-Z0-9_]+$/.test(token);
}

function fmt(n: number): string {
  // Invariant "0.##" — mirrors C# SfuLines.Report formatting.
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/** Client → server verb builders. Kept symmetrical with C# SfuLines. */
export const Verbs = {
  join(room: string, name?: string, token?: string): string {
    let line = `JOIN ${room}`;
    if (name) line += ` name=${encodeURIComponent(name)}`;
    if (token) line += ` token=${token}`;
    return line;
  },
  auth(token: string): string {
    return `AUTH ${token}`;
  },
  /** Claim an invite (or the bootstrap token) into an account; the optional
   * discriminator lets the client reroll pre-commit — taken pairs ERR and do
   * not burn the invite. */
  claim(invite: string, name: string, room: string, discrim?: string): string {
    let line = `CLAIM invite=${invite} name=${encodeURIComponent(name)} room=${encodeURIComponent(room)}`;
    if (discrim !== undefined) line += ` discrim=${discrim}`;
    return line;
  },
  inviteMint(room: string, uses: number, expiresMs?: number): string {
    let line = `INVITE_MINT room=${encodeURIComponent(room)} uses=${uses}`;
    if (expiresMs !== undefined) line += ` expires_ms=${expiresMs}`;
    return line;
  },
  inviteList(): string {
    return 'INVITE_LIST';
  },
  inviteRevoke(token: string): string {
    return `INVITE_REVOKE token=${token}`;
  },
  /** Revokes a session server-side (token possession authorizes it). */
  sessionRevoke(token: string): string {
    return `SESSION_REVOKE token=${token}`;
  },
  /** Channel registry (channel-lifecycle_20260929). kind is advisory
   * text|voice; category references use the category NAME; topic= (empty)
   * clears the topic and category= (empty) uncategorizes. */
  channels(): string {
    return 'CHANNELS';
  },
  channelCreate(name: string, kind: 'text' | 'voice', opts?: { topic?: string; category?: string }): string {
    let line = `CHANNEL_CREATE name=${encodeURIComponent(name)} kind=${kind}`;
    if (opts?.topic !== undefined) line += ` topic=${encodeURIComponent(opts.topic)}`;
    if (opts?.category !== undefined) line += ` category=${encodeURIComponent(opts.category)}`;
    return line;
  },
  channelUpdate(name: string, opts?: { newName?: string; topic?: string; kind?: 'text' | 'voice'; pos?: number; category?: string; anonymous?: boolean; discoverable?: boolean }): string {
    let line = `CHANNEL_UPDATE name=${encodeURIComponent(name)}`;
    if (opts?.newName !== undefined) line += ` new_name=${encodeURIComponent(opts.newName)}`;
    if (opts?.topic !== undefined) line += ` topic=${encodeURIComponent(opts.topic)}`;
    if (opts?.kind !== undefined) line += ` kind=${opts.kind}`;
    if (opts?.pos !== undefined) line += ` pos=${opts.pos}`;
    if (opts?.category !== undefined) line += ` category=${encodeURIComponent(opts.category)}`;
    if (opts?.anonymous !== undefined) line += ` anonymous=${opts.anonymous ? 1 : 0}`;
    if (opts?.discoverable !== undefined) line += ` discoverable=${opts.discoverable ? 1 : 0}`;
    return line;
  },
  channelArchive(name: string): string {
    return `CHANNEL_ARCHIVE name=${encodeURIComponent(name)}`;
  },
  channelUnarchive(name: string): string {
    return `CHANNEL_UNARCHIVE name=${encodeURIComponent(name)}`;
  },
  categoryCreate(name: string): string {
    return `CATEGORY_CREATE name=${encodeURIComponent(name)}`;
  },
  categoryUpdate(name: string, opts?: { newName?: string; pos?: number }): string {
    let line = `CATEGORY_UPDATE name=${encodeURIComponent(name)}`;
    if (opts?.newName !== undefined) line += ` new_name=${encodeURIComponent(opts.newName)}`;
    if (opts?.pos !== undefined) line += ` pos=${opts.pos}`;
    return line;
  },
  categoryDelete(name: string): string {
    return `CATEGORY_DELETE name=${encodeURIComponent(name)}`;
  },
  /** Leaves the current room in place (standing membership is unchanged);
   * the connection may JOIN another channel without reconnecting. */
  leave(): string {
    return 'LEAVE';
  },
  /** Admin: the moderation audit trail (moderation-completion_20260930),
   * filtered and newest-first; AUDIT count + AUDIT_ROW entries. */
  audit(opts?: { actor?: number; room?: string; action?: string; limit?: number }): string {
    let line = 'AUDIT';
    if (opts?.actor !== undefined) line += ` actor=${opts.actor}`;
    if (opts?.room !== undefined) line += ` room=${encodeURIComponent(opts.room)}`;
    if (opts?.action !== undefined) line += ` action=${encodeURIComponent(opts.action)}`;
    if (opts?.limit !== undefined) line += ` limit=${opts.limit}`;
    return line;
  },
  /** Moderator+: bulk hard-delete the channel's newest messages
   * (optionally one user's); PURGED carries the count. */
  purge(room: string, opts?: { user?: number; last?: number }): string {
    let line = `PURGE room=${encodeURIComponent(room)}`;
    if (opts?.user !== undefined) line += ` user=${opts.user}`;
    if (opts?.last !== undefined) line += ` last=${opts.last}`;
    return line;
  },
  /** Owner/admin: disable an account server-wide (sessions revoked, live
   * sockets kicked). Strictly-above-target; owner untouchable. */
  accountDisable(userId: number, reason?: string): string {
    let line = `ACCOUNT_DISABLE user=${userId}`;
    if (reason !== undefined) line += ` reason=${encodeURIComponent(reason)}`;
    return line;
  },
  accountEnable(userId: number): string {
    return `ACCOUNT_ENABLE user=${userId}`;
  },
  /** Admin: mint a bot account (bot-api_20260924); the BOT reply carries
   * the bot_ token exactly once. */
  botMint(name: string, room: string): string {
    return `BOT_MINT name=${encodeURIComponent(name)} room=${encodeURIComponent(room)}`;
  },
  /** Admin: list every bot (BOTS header + BOT_ROW entries). */
  botList(): string {
    return 'BOT_LIST';
  },
  /** Admin: revoke a bot's token (the account row stays). */
  botRevoke(id: number): string {
    return `BOT_REVOKE id=${id}`;
  },
  /** Moderation verbs (moderation-core_20260929). user= carries an account
   * id, or a room-member NAME for anonymous kicks; optional args are
   * omitted when undefined (inviteMint expires_ms precedent). */
  kick(room: string, user: string): string {
    return `KICK room=${encodeURIComponent(room)} user=${user}`;
  },
  ban(room: string, user: string, opts?: { expiresMs?: number; reason?: string }): string {
    let line = `BAN room=${encodeURIComponent(room)} user=${user}`;
    if (opts?.expiresMs !== undefined) line += ` expires_ms=${opts.expiresMs}`;
    if (opts?.reason !== undefined) line += ` reason=${encodeURIComponent(opts.reason)}`;
    return line;
  },
  unban(room: string, user: string): string {
    return `UNBAN room=${encodeURIComponent(room)} user=${user}`;
  },
  mute(room: string, user: string, expiresMs?: number): string {
    return expiresMs !== undefined
      ? `MUTE room=${encodeURIComponent(room)} user=${user} expires_ms=${expiresMs}`
      : `MUTE room=${encodeURIComponent(room)} user=${user}`;
  },
  unmute(room: string, user: string): string {
    return `UNMUTE room=${encodeURIComponent(room)} user=${user}`;
  },
  msgDel(messageId: number): string {
    return `MSGDEL msg=${messageId}`;
  },
  banList(room: string): string {
    return `BANLIST room=${encodeURIComponent(room)}`;
  },
  /** Owner-only role grant; the ROLE line is the direct reply. */
  roleSet(userId: number, role: string): string {
    return `ROLE_SET user=${userId} role=${role}`;
  },
  publish(sid: number, media: 'video' | 'audio', rung?: 1 | 2 | 3, kind?: 'screen'): string {
    let line = `PUBLISH ${sid} ${media}`;
    if (rung !== undefined) line += ` rung=${rung}`;
    if (kind !== undefined) line += ` kind=${kind}`;
    return line;
  },
  unpublish(sid: number): string {
    return `UNPUBLISH ${sid}`;
  },
  subscribe(sid: number, rung: 'auto' | 1 | 2 | 3 = 'auto'): string {
    return rung === 'auto' ? `SUBSCRIBE ${sid} rung=auto` : `SUBSCRIBE ${sid} rung=${rung}`;
  },
  unsubscribe(sid: number): string {
    return `UNSUBSCRIBE ${sid}`;
  },
  keyframe(sid: number, frameId: number): string {
    return `KEYFRAME sid=${sid} frame_id=${frameId}`;
  },
  keyframeReq(sid: number): string {
    return `KEYFRAMEREQ sid=${sid}`;
  },
  config(sid: number, base64: string): string {
    return `CONFIG sid=${sid} data=${base64}`;
  },
  /** Admin: start recording a published sid (m4-vod-selfhost_20260922). */
  recordStart(sid: number): string {
    return `RECORD_START sid=${sid}`;
  },
  /** Admin: stop a recording (auto-finalizes on unpublish/disconnect). */
  recordStop(sid: number): string {
    return `RECORD_STOP sid=${sid}`;
  },
  /** Member-visible listing of a room's recordings. */
  recordings(room: string): string {
    return `RECORDINGS room=${encodeURIComponent(room)}`;
  },
  /** Admin: open a room recording session (recording-mixing_20260924) —
   * every publishing sid is recorded into it. */
  sessionStart(room: string): string {
    return `SESSION_START room=${encodeURIComponent(room)}`;
  },
  /** Admin: close the room's active session and finalize its tracks. */
  sessionStop(room: string): string {
    return `SESSION_STOP room=${encodeURIComponent(room)}`;
  },
  /** Member-visible listing of a room's recording sessions. */
  sessions(room: string): string {
    return `SESSIONS room=${encodeURIComponent(room)}`;
  },
  /** Watch-together (watch-together_20260924): presenter control lines. */
  watchStart(recId: number): string {
    return `WATCH_START rec=${recId}`;
  },
  watchTs(posMs: number, playing: boolean): string {
    return `WATCH_TS pos=${posMs} state=${playing ? 'playing' : 'paused'}`;
  },
  watchStop(): string {
    return 'WATCH_STOP';
  },
  /** Presenter hands control to a room member (escaped name). */
  watchTake(escapedName: string): string {
    return `WATCH_TAKE to=${escapedName}`;
  },
  /** Per-room full-text search (message-search_20260923); limit is
   * optional (server default 20, clamp 50). */
  search(room: string, q: string, limit?: number): string {
    const base = `SEARCH room=${encodeURIComponent(room)} q=${encodeURIComponent(q)}`;
    return limit === undefined ? base : `${base} limit=${limit}`;
  },

  /** Page-before history (history-pagination_20261005); limit optional
   * (server default 50, clamp 100). The reply is OK, then MSG lines in the
   * backfill's shape/order, then a HISTORY_DONE terminator. */
  history(room: string, before: number, limit?: number): string {
    const base = `HISTORY room=${encodeURIComponent(room)} before=${before}`;
    return limit === undefined ? base : `${base} limit=${limit}`;
  },

  /** Server-wide roster request (presence-status_20261005); doubles as a
   * live-transition subscription for the session. */
  roster(): string {
    return 'ROSTER';
  },

  rosterSet(state: 'online' | 'away'): string {
    return `ROSTER_SET state=${state}`;
  },
  /** Per-channel permissions (channel-permissions_20260923): read a
   * room's action thresholds (member-visible). */
  settings(room: string): string {
    return `SETTINGS room=${encodeURIComponent(room)}`;
  },
  /** Change a room's thresholds (effective room admin gated). */
  /** slowmode_s is additive + optional (moderation-core_20260929):
   * absent = keep the stored value, so old clients never reset it. */
  settingsSet(room: string, post: string, voice: string, slowmodeS?: number): string {
    let line = `SETTINGS_SET room=${encodeURIComponent(room)} post=${post} voice=${voice}`;
    if (slowmodeS !== undefined) line += ` slowmode_s=${slowmodeS}`;
    return line;
  },
  /** Grant a per-room role (effective room admin gated); role
   * 'member' clears the grant. */
  roomRole(room: string, user: number, role: string): string {
    return `ROOM_ROLE room=${encodeURIComponent(room)} user=${user} role=${role}`;
  },
  /** List a room's granted roles (member-visible). */
  roomRoles(room: string): string {
    return `ROOM_ROLES room=${encodeURIComponent(room)}`;
  },
  report(sid: number, loss: number, rttUs: number, bufMs: number): string {
    return `REPORT sid=${sid} loss=${fmt(loss)} rtt=${rttUs} buf=${fmt(bufMs)}`;
  },
  msg(text: string): string {
    return `MSG text=${encodeURIComponent(text)}`;
  },
  /** Edits a message (message-editing_20261005) — author-only on the
   * wire; the server refuses empty edits (removal is MSGDEL's job). */
  msgEdit(room: string, msg: number, text: string): string {
    return `MSGEDIT room=${encodeURIComponent(room)} msg=${msg} text=${encodeURIComponent(text)}`;
  },
  /** Composition signal (typing-indicators_20261005): ephemeral, live
   * only — the server buckets to ≈1 relay per 2s per session. */
  typing(room: string): string {
    return `TYPING room=${encodeURIComponent(room)}`;
  },
  react(room: string, msg: number, emoji: string): string {
    return `REACT room=${encodeURIComponent(room)} msg=${msg} emoji=${encodeURIComponent(emoji)}`;
  },
  unreact(room: string, msg: number, emoji: string): string {
    return `UNREACT room=${encodeURIComponent(room)} msg=${msg} emoji=${encodeURIComponent(emoji)}`;
  },
  presence(muted: boolean, deafened: boolean): string {
    return `PRESENCE muted=${muted} deafened=${deafened}`;
  },
  speaking(on: boolean): string {
    return `SPEAKING state=${on ? 'on' : 'off'}`;
  },
  token(room: string): string {
    return `TOKEN room=${encodeURIComponent(room)}`;
  },
  bye(): string {
    return 'BYE';
  },
  ping(): string {
    return 'PING';
  },
} as const;

/** The reactable quick palette (reactions_20260929) — must match the
 * server's ReactionPalette byte for byte (❤️ includes its variation
 * selector). */
export const REACTION_PALETTE: readonly string[] = ['👍', '❤️', '😂', '😮', '😢', '🎉'];

/** Sharing kind of a publication; null = camera default (M3 screens). */
export type PubKind = 'screen' | null;

/** Account role on IDENT/CLAIMED lines. `moderator` sits between member
 * and admin (moderation-core_20260929); `bot` marks an admin-minted
 * voice-only machine account (bot-api_20260924). */
export type UserRole = 'owner' | 'admin' | 'moderator' | 'member' | 'bot';

/** Server → client event lines, parsed into typed shapes. Identity fields
 * (`user`/`discrim`) are present only for claimed accounts. */
export type ServerEvent =
  | { kind: 'ok' }
  | { kind: 'err'; reason: string }
  | { kind: 'joined'; name: string; user?: number; discrim?: string; bot?: boolean }
  | { kind: 'left'; name: string; user?: number; discrim?: string }
  | { kind: 'msg'; from: string; tsMs: number; text: string; user?: number; id?: number; deleted?: boolean; editedMs?: number }
  /** A room-wide edit broadcast (message-editing_20261005): author +
  * server-stamped edit time; the author's own relay copy included. */
  | { kind: 'msgEdited'; msg: number; user: number; name: string; text: string; editedMs: number }
  /** Ephemeral composition signal (typing-indicators_20261005): live
  * only — never stored, never replayed. user= rides claimed accounts
  * only (additive identity precedent). */
  | { kind: 'typing'; room: string; user?: number; name: string }
  | { kind: 'members'; names: string[] }
  | { kind: 'channels'; count: number }
  | { kind: 'audit'; count: number }
  | { kind: 'account'; user: number; disabled: boolean }
  | { kind: 'auditRow'; id: number; actor: string | null; action: string; room: string | null; target: string | null; detail: string | null; ok: boolean; tsMs: number }
  | { kind: 'purged'; room: string; count: number; by: string }
  | { kind: 'channelRow'; name: string; chanKind: 'text' | 'voice'; topic: string | null; pos: number; category: string | null; catPos: number; anon: boolean; disc: boolean; archived: boolean }
  | { kind: 'channel'; name: string; chanKind: 'text' | 'voice'; topic: string | null; pos: number; category: string | null; catPos: number; anon: boolean; disc: boolean; archived: boolean }
  | { kind: 'pubs'; entries: Array<{ name: string; sid: number; media: 'video' | 'audio'; rung: number | null; kind: PubKind }> }
  | { kind: 'presence'; name: string; muted: boolean; deafened: boolean }
  | { kind: 'speaking'; name: string; speaking: boolean }
  | { kind: 'keyframe'; sid: number; frameId: number }
  | { kind: 'config'; sid: number; base64: string }
  | { kind: 'token'; token: string }
  | { kind: 'claimed'; user: number; name: string; discrim: string; role: UserRole; session: string }
  | { kind: 'ident'; user: number; name: string; discrim: string; role: UserRole }
  | { kind: 'bot'; id: number; name: string; discrim: string; room: string; token: string }
  | { kind: 'bots'; count: number }
  | { kind: 'botRow'; id: number; name: string; room: string; createdMs: number; revoked: boolean }
  | { kind: 'invites'; count: number }
  | { kind: 'invite'; token: string; room: string; maxUses: number; uses: number; expiresMs: number | null; revoked: boolean }
  | { kind: 'viewers'; sid: number; count: number }
  | { kind: 'published'; name: string; sid: number; media: 'video' | 'audio'; rung: number | null; pubKind: PubKind }
  | { kind: 'unpublished'; name: string; sid: number; media: 'video' | 'audio'; rung: number | null; pubKind: PubKind }
  | { kind: 'recording'; rec: number; sid: number; state: 'started' | 'stopped' }
  | { kind: 'recordings'; count: number }
  | { kind: 'recordingRow'; rec: number; room: string; publisher: string; startedMs: number; endedMs: number; sizeBytes: number; state: 'recording' | 'completed'; sess: number }
  | { kind: 'watch'; rec: number; posMs: number; state: 'playing' | 'paused'; by: string; atMs: number }
  | { kind: 'watchTaken'; by: string; atMs: number }
  | { kind: 'watchStop'; rec: number }
  | { kind: 'sessionStarted'; sess: number; room: string; recorded: number }
  | { kind: 'sessionStopped'; sess: number; room: string }
  | { kind: 'session'; sess: number; room: string; state: 'started' | 'stopped' }
  | { kind: 'sessions'; count: number }
  | { kind: 'sessionRow'; sess: number; room: string; startedMs: number; endedMs: number; recordings: number; state: 'recording' | 'completed' }
  | { kind: 'clip'; clip: number; rec: number; state: 'minted' | 'deleted' }
  | { kind: 'searched'; count: number }
  | { kind: 'searchRow'; msg: number; room: string; from: string; tsMs: number; text: string }
  | { kind: 'settings'; room: string; postMin: string; voiceMin: string; you: string; slowModeS: number }
  | { kind: 'roomRole'; room: string; user: number; role: string }
  | { kind: 'roomRoles'; count: number }
  | { kind: 'roomRoleRow'; user: number; name: string; role: string }
  | { kind: 'home'; room: string; node: string }
  | { kind: 'kicked'; room: string; user: string; by: string }
  | { kind: 'bans'; count: number }
  | { kind: 'banRow'; user: string; reason: string | null; expiresMs: number | null; createdBy: string | null }
  | { kind: 'msgdel'; msg: number }
  | { kind: 'reacted'; msg: number; user: number; name: string; emoji: string; count: number }
  | { kind: 'unreacted'; msg: number; user: number; name: string; emoji: string; count: number }
  | { kind: 'reactions'; msg: number; emoji: string; count: number; names: string[] }
  | { kind: 'activity'; room: string; user?: number; name: string; mentioned: boolean }
  | { kind: 'historyDone'; room: string; count: number; remaining: boolean }
  | { kind: 'rosterCount'; count: number }
  | { kind: 'rosterRow'; user: number; name: string; state: 'online' | 'away' | 'offline'; bot?: boolean }
  | { kind: 'role'; user: number; role: string }
  | { kind: 'unknown'; line: string };

export function parseServerLine(line: string): ServerEvent {
  const parsed = parseControlLine(line);
  switch (parsed.verb) {
    case 'OK':
      return { kind: 'ok' };
    case 'ERR':
      return { kind: 'err', reason: decodeArg(parsed.args['reason']) };
    case 'JOINED':
    case 'LEFT': {
      const userRaw = parsed.args['user'];
      const user = userRaw !== undefined ? Number(userRaw) : undefined;
      const discrim = parsed.args['discrim'];
      const name = decodeArg(parsed.args['name'] ?? '');
      const bot = parsed.args['bot'] === '1' || undefined;
      return parsed.verb === 'JOINED'
        ? { kind: 'joined', name, user, discrim, bot }
        : { kind: 'left', name, user, discrim };
    }
    case 'MSG': {
      const from = decodeArg(parsed.args['from'] ?? '');
      const tsMs = Number(parsed.args['ts'] ?? '0');
      const text = decodeArg(parsed.args['text'] ?? '');
      const userRaw = parsed.args['user'];
      const user = userRaw !== undefined ? Number(userRaw) : undefined;
      const idRaw = parsed.args['id'];
      const id = idRaw !== undefined ? Number(idRaw) : undefined;
      const deleted = parsed.args['deleted'] === '1' || undefined;
      const editedRaw = parsed.args['edited_ms'];
      const editedMs = editedRaw !== undefined && editedRaw !== '' ? Number(editedRaw) : undefined;
      return { kind: 'msg', from, tsMs, text, user, id, deleted, editedMs };
    }
    case 'TYPING': {
      const room = decodeArg(parsed.args['room'] ?? '');
      const userRaw = parsed.args['user'];
      const user = userRaw !== undefined ? Number(userRaw) : undefined;
      const name = decodeArg(parsed.args['name'] ?? '');
      return { kind: 'typing', room, user, name };
    }
    case 'MSGEDITED': {
      const msg = Number(parsed.args['msg'] ?? '0');
      const user = Number(parsed.args['user'] ?? '0');
      const name = decodeArg(parsed.args['name'] ?? '');
      const text = decodeArg(parsed.args['text'] ?? '');
      const editedMs = Number(parsed.args['edited_ms'] ?? '0');
      return { kind: 'msgEdited', msg, user, name, text, editedMs };
    }
    case 'ACTIVITY':
      // Cross-channel unread (chat-notifications_20261005): a content-free
      // pointer relayed to other-room standing members after a MSG. user=
      // names the SENDER (claimed only); mentioned= was computed per
      // RECIPIENT server-side.
      return {
        kind: 'activity',
        room: decodeArg(parsed.args['room'] ?? ''),
        user: parsed.args['user'] !== undefined ? Number(parsed.args['user']) : undefined,
        name: decodeArg(parsed.args['name'] ?? ''),
        mentioned: parsed.args['mentioned'] === '1',
      };
    case 'ROSTER':
      return { kind: 'rosterCount', count: Number(parsed.args['count'] ?? '0') };
    case 'ROSTER_ROW':
      return {
        kind: 'rosterRow',
        user: Number(parsed.args['user'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        state: (parsed.args['state'] ?? 'online') as 'online' | 'away' | 'offline',
        bot: parsed.args['bot'] === '1' || undefined,
      };
    case 'HISTORY_DONE':
      // Terminator closing every HISTORY reply (history-pagination_20261005):
      // the MSG burst between OK and this line is a page, never live traffic.
      return {
        kind: 'historyDone',
        room: decodeArg(parsed.args['room'] ?? ''),
        count: Number(parsed.args['count'] ?? '0'),
        remaining: parsed.args['remaining'] === '1',
      };
    case 'CLAIMED':
    case 'IDENT': {
      const user = Number(parsed.args['user'] ?? '0');
      const name = decodeArg(parsed.args['name'] ?? '');
      const discrim = parsed.args['discrim'] ?? '';
      const role = (parsed.args['role'] ?? 'member') as UserRole;
      if (parsed.verb === 'CLAIMED')
        return { kind: 'claimed', user, name, discrim, role, session: parsed.args['session'] ?? '' };
      return { kind: 'ident', user, name, discrim, role };
    }
    case 'BOT':
      // Minted-bot reply (bot-api_20260924): the bot_ token rides this line
      // exactly once; BOT_ROW below is the listing shape.
      return {
        kind: 'bot',
        id: Number(parsed.args['id'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        discrim: parsed.args['discrim'] ?? '',
        room: decodeArg(parsed.args['room'] ?? ''),
        token: parsed.args['token'] ?? '',
      };
    case 'BOTS':
      return { kind: 'bots', count: Number(parsed.args['count'] ?? '0') };
    case 'BOT_ROW':
      return {
        kind: 'botRow',
        id: Number(parsed.args['id'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        room: decodeArg(parsed.args['room'] ?? ''),
        createdMs: Number(parsed.args['created_ms'] ?? '0'),
        revoked: parsed.args['revoked'] === 'true',
      };
    case 'INVITES':
      return { kind: 'invites', count: Number(parsed.args['count'] ?? '0') };
    case 'INVITE': {
      const expiresRaw = parsed.args['expires_ms'];
      return {
        kind: 'invite',
        token: parsed.args['token'] ?? '',
        room: decodeArg(parsed.args['room'] ?? ''),
        maxUses: Number(parsed.args['max_uses'] ?? '0'),
        uses: Number(parsed.args['uses'] ?? '0'),
        expiresMs: expiresRaw !== undefined ? Number(expiresRaw) : null,
        revoked: parsed.args['revoked'] === 'true',
      };
    }
    case 'MEMBERS': {
      const raw = parsed.args['names'] ?? '';
      const names = raw.length === 0 ? [] : raw.split(',').map(decodeArg);
      return { kind: 'members', names };
    }
    case 'CHANNELS':
      return { kind: 'channels', count: Number(parsed.args['count'] ?? '0') };
    case 'CHANNEL_ROW':
    case 'CHANNEL': {
      // Row/broadcast share one shape (chanKind because `kind` is the event
      // discriminator); omitted optional args read as null. archived is
      // always carried as 0|1.
      const ev = {
        kind: parsed.verb === 'CHANNEL' ? 'channel' : 'channelRow',
        name: decodeArg(parsed.args['name'] ?? ''),
        chanKind: (parsed.args['kind'] ?? 'text') as 'text' | 'voice',
        topic: parsed.args['topic'] !== undefined ? decodeArg(parsed.args['topic']) : null,
        pos: Number(parsed.args['pos'] ?? '0'),
        category: parsed.args['category'] !== undefined ? decodeArg(parsed.args['category']) : null,
        catPos: Number(parsed.args['catpos'] ?? '-1'),
        anon: parsed.args['anon'] !== '0',
        disc: parsed.args['disc'] === '1',
        archived: parsed.args['archived'] === '1',
      };
      return parsed.verb === 'CHANNEL'
        ? { ...ev, kind: 'channel' } as const
        : { ...ev, kind: 'channelRow' } as const;
    }
    case 'AUDIT':
      return { kind: 'audit', count: Number(parsed.args['count'] ?? '0') };
    case 'ACCOUNT':
      return {
        kind: 'account',
        user: Number(parsed.args['user'] ?? '0'),
        disabled: parsed.args['disabled'] === '1',
      };
    case 'AUDIT_ROW':
      return {
        kind: 'auditRow',
        id: Number(parsed.args['id'] ?? '0'),
        actor: parsed.args['actor'] !== undefined ? decodeArg(parsed.args['actor']) : null,
        action: decodeArg(parsed.args['action'] ?? ''),
        room: parsed.args['room'] !== undefined ? decodeArg(parsed.args['room']) : null,
        target: parsed.args['target'] !== undefined ? decodeArg(parsed.args['target']) : null,
        detail: parsed.args['detail'] !== undefined ? decodeArg(parsed.args['detail']) : null,
        ok: parsed.args['ok'] !== '0',
        tsMs: Number(parsed.args['ts'] ?? '0'),
      };
    case 'PURGED':
      return {
        kind: 'purged',
        room: decodeArg(parsed.args['room'] ?? ''),
        count: Number(parsed.args['count'] ?? '0'),
        by: decodeArg(parsed.args['by'] ?? ''),
      };
    case 'PUBS': {
      const raw = parsed.args['entries'] ?? '';
      const entries = raw.length === 0
        ? []
        : raw.split(',').map((entry) => {
            const parts = entry.split(':');
            const [name, sid, media] = parts;
            const rawRung = parts[3];
            // Rungs are count-agnostic passthrough (third rung landed with
            // wasm-encoder_20261008): any numeric rung parses as a number.
            const rung = rawRung !== undefined && /^\d+$/.test(rawRung) ? Number(rawRung) : null;
            const rawKind = parts[4];
            const kind: PubKind = rawKind === 'screen' ? 'screen' : null;
            return {
              name: decodeArg(name ?? ''),
              sid: Number(sid ?? '0'),
              media: media === 'audio' ? ('audio' as const) : ('video' as const),
              rung,
              kind,
            };
          });
      return { kind: 'pubs', entries };
    }
    case 'PRESENCE': {
      return {
        kind: 'presence',
        name: decodeArg(parsed.args['name'] ?? ''),
        muted: parsed.args['muted'] === 'true',
        deafened: parsed.args['deafened'] === 'true',
      };
    }
    case 'TOKEN':
      return { kind: 'token', token: parsed.args['token'] ?? '' };
    case 'KEYFRAME':
      return {
        kind: 'keyframe',
        sid: Number(parsed.args['sid'] ?? '0'),
        frameId: Number(parsed.args['frame_id'] ?? '0'),
      };
    case 'CONFIG':
      return { kind: 'config', sid: Number(parsed.args['sid'] ?? '0'), base64: parsed.args['data'] ?? '' };
    case 'VIEWERS':
      return {
        kind: 'viewers',
        sid: Number(parsed.args['sid'] ?? '0'),
        count: Number(parsed.args['count'] ?? '0'),
      };
    case 'PUBLISHED':
    case 'UNPUBLISHED': {
      const media = parsed.args['media'] === 'audio' ? 'audio' : 'video';
      const sid = Number(parsed.args['sid'] ?? '0');
      const name = decodeArg(parsed.args['name'] ?? '');
      const rawRung = parsed.args['rung'];
      // Count-agnostic passthrough (see PUBS above).
      const rung = rawRung !== undefined && /^\d+$/.test(rawRung) ? Number(rawRung) : null;
      const pubKind: PubKind = parsed.args['kind'] === 'screen' ? 'screen' : null;
      return parsed.verb === 'PUBLISHED'
        ? { kind: 'published', name, sid, media, rung, pubKind }
        : { kind: 'unpublished', name, sid, media, rung, pubKind };
    }
    case 'SPEAKING': {
      return {
        kind: 'speaking',
        name: decodeArg(parsed.args['name'] ?? ''),
        speaking: parsed.args['state'] === 'on',
      };
    }
    case 'RECORDING':
      return {
        kind: 'recording',
        rec: Number(parsed.args['rec'] ?? '0'),
        sid: Number(parsed.args['sid'] ?? '0'),
        state: parsed.args['state'] === 'stopped' ? 'stopped' : 'started',
      };
    case 'RECORDINGS':
      return { kind: 'recordings', count: Number(parsed.args['count'] ?? '0') };
    case 'RECORDING_ROW': {
      const endedRaw = parsed.args['ended_ms'];
      return {
        kind: 'recordingRow',
        rec: Number(parsed.args['rec'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
        publisher: decodeArg(parsed.args['publisher'] ?? ''),
        startedMs: Number(parsed.args['started_ms'] ?? '0'),
        endedMs: endedRaw !== undefined ? Number(endedRaw) : 0,
        sizeBytes: Number(parsed.args['size'] ?? '0'),
        state: parsed.args['state'] === 'completed' ? 'completed' : 'recording',
        sess: Number(parsed.args['sess'] ?? '0'),
      };
    }
    case 'WATCH':
      return {
        kind: 'watch',
        rec: Number(parsed.args['rec'] ?? '0'),
        posMs: Number(parsed.args['pos'] ?? '0'),
        state: parsed.args['state'] === 'playing' ? 'playing' : 'paused',
        by: decodeArg(parsed.args['by'] ?? ''),
        atMs: Number(parsed.args['at'] ?? '0'),
      };
    case 'WATCH_TAKEN':
      return {
        kind: 'watchTaken',
        by: decodeArg(parsed.args['by'] ?? ''),
        atMs: Number(parsed.args['at'] ?? '0'),
      };
    case 'WATCH_STOP':
      return { kind: 'watchStop', rec: Number(parsed.args['rec'] ?? '0') };
    case 'SESSION_STARTED':
      return {
        kind: 'sessionStarted',
        sess: Number(parsed.args['sess'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
        recorded: Number(parsed.args['recorded'] ?? '0'),
      };
    case 'SESSION_STOPPED':
      return {
        kind: 'sessionStopped',
        sess: Number(parsed.args['sess'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
      };
    case 'SESSION':
      return {
        kind: 'session',
        sess: Number(parsed.args['sess'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
        state: parsed.args['state'] === 'stopped' ? 'stopped' : 'started',
      };
    case 'SESSIONS':
      return { kind: 'sessions', count: Number(parsed.args['count'] ?? '0') };
    case 'SESSION_ROW':
      return {
        kind: 'sessionRow',
        sess: Number(parsed.args['sess'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
        startedMs: Number(parsed.args['started_ms'] ?? '0'),
        endedMs: Number(parsed.args['ended_ms'] ?? '0'),
        recordings: Number(parsed.args['recordings'] ?? '0'),
        state: parsed.args['state'] === 'completed' ? 'completed' : 'recording',
      };
    case 'CLIP':
      // Clip lifecycle (vod-completion_20260923): broadcast on HTTP upload/
      // delete so open panels refresh; mirrors the RECORDING event shape.
      return {
        kind: 'clip',
        clip: Number(parsed.args['clip'] ?? '0'),
        rec: Number(parsed.args['rec'] ?? '0'),
        state: parsed.args['state'] === 'deleted' ? 'deleted' : 'minted',
      };
    case 'SEARCHED':
      // Search replies (message-search_20260923): count line then ranked
      // rows (SEARCH_ROW → 'searchRow').
      return { kind: 'searched', count: Number(parsed.args['count'] ?? '0') };
    case 'SEARCH_ROW':
      return {
        kind: 'searchRow',
        msg: Number(parsed.args['msg'] ?? '0'),
        room: decodeArg(parsed.args['room'] ?? ''),
        from: decodeArg(parsed.args['from'] ?? ''),
        tsMs: Number(parsed.args['ts'] ?? '0'),
        text: decodeArg(parsed.args['text'] ?? ''),
      };
    case 'SETTINGS':
      // Reply to a read AND the change broadcast — identical shape, both
      // mean "this is the room's current thresholds"
      // (channel-permissions_20260923).
      return {
        kind: 'settings',
        room: decodeArg(parsed.args['room'] ?? ''),
        postMin: parsed.args['post_min'] ?? 'member',
        voiceMin: parsed.args['voice_min'] ?? 'member',
        you: parsed.args['you'] ?? 'member',
        slowModeS: Number(parsed.args['slowmode_s'] ?? '0'),
      };
    case 'ROOM_ROLE':
      return {
        kind: 'roomRole',
        room: decodeArg(parsed.args['room'] ?? ''),
        user: Number(parsed.args['user'] ?? '0'),
        role: parsed.args['role'] ?? 'member',
      };
    case 'ROOM_ROLES':
      return { kind: 'roomRoles', count: Number(parsed.args['count'] ?? '0') };
    case 'ROOM_ROLE_ROW':
      return {
        kind: 'roomRoleRow',
        user: Number(parsed.args['user'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        role: parsed.args['role'] ?? 'member',
      };
    case 'KICKED':
      return {
        kind: 'kicked',
        room: decodeArg(parsed.args['room'] ?? ''),
        user: parsed.args['user'] ?? '',
        by: decodeArg(parsed.args['by'] ?? ''),
      };
    case 'BANS':
      return { kind: 'bans', count: Number(parsed.args['count'] ?? '0') };
    case 'BAN_ROW': {
      const rowExpires = parsed.args['expires_ms'];
      const rowReason = parsed.args['reason'];
      const rowCreated = parsed.args['created_by'];
      return {
        kind: 'banRow',
        user: parsed.args['user'] ?? '',
        reason: rowReason !== undefined ? decodeArg(rowReason) : null,
        expiresMs: rowExpires !== undefined ? Number(rowExpires) : null,
        createdBy: rowCreated !== undefined ? decodeArg(rowCreated) : null,
      };
    }
    case 'MSGDEL':
      return { kind: 'msgdel', msg: Number(parsed.args['msg'] ?? '0') };
    case 'REACTED':
      return {
        kind: 'reacted',
        msg: Number(parsed.args['msg'] ?? '0'),
        user: Number(parsed.args['user'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        emoji: decodeArg(parsed.args['emoji'] ?? ''),
        count: Number(parsed.args['count'] ?? '0'),
      };
    case 'UNREACTED':
      return {
        kind: 'unreacted',
        msg: Number(parsed.args['msg'] ?? '0'),
        user: Number(parsed.args['user'] ?? '0'),
        name: decodeArg(parsed.args['name'] ?? ''),
        emoji: decodeArg(parsed.args['emoji'] ?? ''),
        count: Number(parsed.args['count'] ?? '0'),
      };
    case 'REACTIONS': {
      // Names escape individually and join with RAW commas (MEMBERS
      // precedent) — split first, decode after, so a comma inside a name
      // survives as itself.
      const rawNames = parsed.args['names'] ?? '';
      const names = rawNames.length === 0 ? [] : rawNames.split(',').map(decodeArg);
      return {
        kind: 'reactions',
        msg: Number(parsed.args['msg'] ?? '0'),
        emoji: decodeArg(parsed.args['emoji'] ?? ''),
        count: Number(parsed.args['count'] ?? '0'),
        names,
      };
    }
    case 'ROLE':
      return {
        kind: 'role',
        user: Number(parsed.args['user'] ?? '0'),
        role: parsed.args['role'] ?? 'member',
      };
    case 'HOME':
      // Reserved clustering seam (federation-client_20260928): no server
      // emits it yet; the client treats it as "relocate the WS".
      return {
        kind: 'home',
        room: decodeArg(parsed.args['room'] ?? ''),
        node: parsed.args['node'] ?? '',
      };
    default:
      return { kind: 'unknown', line };
  }
}

function decodeArg(value: string): string {
  // '+' is a literal plus on this wire, matching C# Uri.EscapeDataString.
  return decodeURIComponent(value);
}
