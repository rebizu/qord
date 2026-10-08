namespace Qord.Sfu.Protocol;

/// <summary>SFU control verbs (handoff §2) with typed line builders.
/// Parsing shared with <see cref="ControlLine"/>.</summary>
public static class SfuVerbs
{
    public const string Join = "JOIN";
    public const string Auth = "AUTH";
    public const string Claim = "CLAIM";
    public const string InviteMint = "INVITE_MINT";
    public const string InviteList = "INVITE_LIST";
    public const string InviteRevoke = "INVITE_REVOKE";
    public const string SessionRevoke = "SESSION_REVOKE";
    public const string BotMint = "BOT_MINT";
    public const string BotList = "BOT_LIST";
    public const string BotRevoke = "BOT_REVOKE";
    public const string Publish = "PUBLISH";
    public const string Unpublish = "UNPUBLISH";
    public const string Subscribe = "SUBSCRIBE";
    public const string Unsubscribe = "UNSUBSCRIBE";
    public const string Keyframe = "KEYFRAME";
    public const string KeyframeReq = "KEYFRAMEREQ";
    public const string Report = "REPORT";
    public const string Config = "CONFIG";
    public const string RecordStart = "RECORD_START";
    public const string RecordStop = "RECORD_STOP";
    public const string Recordings = "RECORDINGS";
    public const string WatchStart = "WATCH_START";
    public const string WatchTs = "WATCH_TS";
    public const string WatchStop = "WATCH_STOP";
    public const string WatchTake = "WATCH_TAKE";
    public const string SessionStart = "SESSION_START";
    public const string SessionStop = "SESSION_STOP";
    public const string Sessions = "SESSIONS";
    public const string Search = "SEARCH";
    public const string Settings = "SETTINGS";
    public const string SettingsSet = "SETTINGS_SET";
    public const string RoleSet = "ROLE_SET";
    public const string MsgDel = "MSGDEL";
    public const string History = "HISTORY";
    public const string Roster = "ROSTER";
    public const string RosterSet = "ROSTER_SET";
    public const string React = "REACT";
    public const string Unreact = "UNREACT";
    public const string BanList = "BANLIST";
    public const string Kick = "KICK";
    public const string Ban = "BAN";
    public const string Unban = "UNBAN";
    public const string Mute = "MUTE";
    public const string Unmute = "UNMUTE";
    public const string RoomRole = "ROOM_ROLE";
    public const string RoomRoles = "ROOM_ROLES";

    // Channel lifecycle (channel-lifecycle_20260929). Channels are explicit
    // registry rows keyed by name; kind is advisory; archive-only (no hard
    // delete). LEAVE leaves the current room in place (in-place switching).
    public const string Channels = "CHANNELS";
    public const string ChannelCreate = "CHANNEL_CREATE";
    public const string ChannelUpdate = "CHANNEL_UPDATE";
    public const string ChannelArchive = "CHANNEL_ARCHIVE";
    public const string ChannelUnarchive = "CHANNEL_UNARCHIVE";
    public const string CategoryCreate = "CATEGORY_CREATE";
    public const string CategoryUpdate = "CATEGORY_UPDATE";
    public const string CategoryDelete = "CATEGORY_DELETE";
    public const string Leave = "LEAVE";

    // Moderation completion (moderation-completion_20260930). PURGE is the
    // bulk hard delete; AUDIT reads the admin-action trail.
    public const string Purge = "PURGE";
    public const string Audit = "AUDIT";

    // Account disable (moderation-completion_20260930). ACCOUNT is the
    // direct reply (ROLE precedent).
    public const string AccountDisable = "ACCOUNT_DISABLE";
    public const string AccountEnable = "ACCOUNT_ENABLE";
    public const string AccountReply = "ACCOUNT";
    public const string Msg = "MSG";
    public const string Token = "TOKEN";
    public const string Members = "MEMBERS";
    public const string Pubs = "PUBS";
    public const string Presence = "PRESENCE";
    public const string Speaking = "SPEAKING";
    public const string Viewers = "VIEWERS";
    public const string Bye = "BYE";
    public const string Pong = "PONG";

    // Server→client identity lines (users-invites_20260922).
    public const string ClaimedReply = "CLAIMED";
    public const string IdentReply = "IDENT";
    public const string InvitesReply = "INVITES";
    public const string InviteReply = "INVITE";

    // Moderation lines (moderation-core_20260929). ROLE is the direct reply
    // to ROLE_SET (CLAIMED/INVITE precedent — dedicated reply verbs skip OK).
    // KICKED is the kick/ban room relay; MSGDEL doubles as the deletion
    // relay; BANS/BAN_ROW are the BANLIST listing pair.
    public const string RoleReply = "ROLE";
    public const string KickedReply = "KICKED";
    public const string BansReply = "BANS";
    public const string BanRowReply = "BAN_ROW";
    public const string MsgDelReply = "MSGDEL";

    // Message editing (message-editing_20261005). MSGEDIT is the client
    // verb (author-only); MSGEDITED is the room-wide broadcast — the
    // server-stamped edit time lets stateless clients converge.
    public const string MsgEdit = "MSGEDIT";
    public const string MsgEditedReply = "MSGEDITED";

    // Typing indicators (typing-indicators_20261005). One verb both ways:
    // the client announces, the room-wide relay carries the typer's
    // identity additively (claimed accounts only). Ephemeral — never
    // stored, never replayed.
    public const string Typing = "TYPING";

    // Reaction lines (reactions_20260929). REACTED/UNREACTED carry the
    // post-apply aggregate so stateless clients converge; REACTIONS is the
    // history-replay row (BAN_ROW/RECORDING_ROW precedent — own verb so a
    // stateless parser can tell it from the live updates).
    public const string ReactedReply = "REACTED";
    public const string UnreactedReply = "UNREACTED";
    public const string ReactionsReply = "REACTIONS";

    // Bot lines (bot-api_20260924). BOT (mint reply) vs BOT_ROW (listing
    // entry) are different verbs so a stateless parser can tell them apart —
    // INVITES/INVITE and RECORDINGS/RECORDING_ROW precedent.
    public const string BotReply = "BOT";
    public const string BotsReply = "BOTS";
    public const string BotRowReply = "BOT_ROW";

    // Recording lines (m4-vod-selfhost_20260922).
    public const string RecordingsReply = "RECORDINGS";
    public const string RecordingEvent = "RECORDING";

    // Channel lines (channel-lifecycle_20260929). CHANNELS + CHANNEL_ROW are
    // the listing pair (RECORDINGS/RECORDING_ROW precedent); CHANNEL is the
    // full-row mutation broadcast (stateless clients converge).
    public const string ChannelsReply = "CHANNELS";
    public const string ChannelRowReply = "CHANNEL_ROW";
    public const string ChannelEvent = "CHANNEL";

    // Moderation-completion lines. PURGED is the direct reply AND the room
    // relay (ROLE precedent); AUDIT + AUDIT_ROW are the listing pair.
    public const string PurgedReply = "PURGED";
    public const string AuditReply = "AUDIT";
    public const string AuditRowReply = "AUDIT_ROW";

    // Cluster relocation (clustering_20260930): the reserved verb goes
    // live — emitted on JOIN of a room owned by another node; the client
    // relocates its whole connection (chat, presence, voice, video).
    public const string Home = "HOME";
}

/// <summary>Media type byte of the binary envelope prefix.</summary>
public enum SfuMedia : byte
{
    Video = 0,
    Audio = 1,
}

/// <summary>Rung selection for SUBSCRIBE (three rungs since
/// wasm-encoder_20261008: native + 160×120 + 640×480; the SFU is
/// count-agnostic — this records what the subscriber asked for).</summary>
public enum RungSelection
{
    Auto = 0,
    Rung1 = 1,
    Rung2 = 2,
    Rung3 = 3,
}

/// <summary>Line builders for the SFU verb set. Kept symmetrical with the TS
/// side in packages/protocol (golden-transcript tested). Server→client event
/// lines included; free-text k=v values are URI-escaped so the line grammar
/// stays space-separated.</summary>
public static class SfuLines
{
    public static string Ok() => "OK";

    public static string Error(string reason) => $"ERR reason={Uri.EscapeDataString(reason)}";

    /// <summary>JOINED announces a room member. Identity (`user=`/`discrim=`)
    /// rides only for claimed accounts, `bot=1` only for bot accounts
    /// (bot-api_20260924) — both additive, absent for anonymous sessions.</summary>
    public static string Joined(string name, long? userId = null, string? discriminator = null, bool bot = false)
        => $"JOINED name={Uri.EscapeDataString(name)}{IdentitySuffix(userId, discriminator)}{(bot && userId is not null ? " bot=1" : "")}";

    public static string Left(string name, long? userId = null, string? discriminator = null)
        => $"LEFT name={Uri.EscapeDataString(name)}{IdentitySuffix(userId, discriminator)}";

    /// <summary>` user=` + ` discrim=` args appended when the member holds an
    /// account; absent for anonymous (M0-style) sessions.</summary>
    private static string IdentitySuffix(long? userId, string? discriminator)
        => userId is null ? "" : $" user={userId} discrim={discriminator}";

    /// <summary>Post-AUTH identity line for claimed sessions (after OK,
    /// before the backfill); anonymous AUTH keeps the bare M0 reply.</summary>
    public static string Ident(long userId, string name, string discriminator, string role)
        => $"IDENT user={userId} name={Uri.EscapeDataString(name)} discrim={discriminator} role={role}";

    /// <summary>Minted bot reply (bot-api_20260924): the bot_ token appears
    /// here exactly once — only its SHA-256 is stored server-side.
    /// (Golden-tested mirror of the TS 'bot' event.)</summary>
    public static string Bot(long id, string name, string discriminator, string room, string token)
        => $"BOT id={id} name={Uri.EscapeDataString(name)} discrim={discriminator}"
           + $" room={Uri.EscapeDataString(room)} token={token}";

    /// <summary>BOT_LIST header; the count of BOT_ROW lines that follow.</summary>
    public static string Bots(int count) => $"BOTS count={count}";

    /// <summary>One bot for the admin list; revoked bots stay listed (flagged)
    /// — revocation kills the credential, never the account row.</summary>
    public static string BotRow(long id, string name, string room, long createdMs, bool revoked)
        => $"BOT_ROW id={id} name={Uri.EscapeDataString(name)} room={Uri.EscapeDataString(room)}"
           + $" created_ms={createdMs} revoked={(revoked ? "true" : "false")}";

    /// <summary>Successful account claim: the session token is shown exactly
    /// once; the client stores it and authenticates with AUTH afterwards.</summary>
    public static string Claimed(long userId, string name, string discriminator, string role, string session)
        => $"CLAIMED user={userId} name={Uri.EscapeDataString(name)} discrim={discriminator} role={role} session={session}";

    /// <summary>One invite for the admin panel: minted reply and INVITE_LIST
    /// entry share the grammar; expires_ms is omitted when unset, and
    /// revoked=true appears only once an admin revoked the invite.</summary>
    public static string Invite(string token, string room, long maxUses, long uses, long? expiresMs = null, bool revoked = false)
        => $"INVITE token={token} room={Uri.EscapeDataString(room)} max_uses={maxUses} uses={uses}"
           + (expiresMs is null ? "" : $" expires_ms={expiresMs}")
           + (revoked ? " revoked=true" : "");

    /// <summary>Channel listing + broadcast rows (channel-lifecycle_
    /// 20260929). One shape for CHANNEL_ROW and CHANNEL: topic/category
    /// omitted when uncategorized; catpos always carried (broadcast upserts
    /// need the category order); archived always 0|1.</summary>
    public static string ChannelsReply(int count) => $"CHANNELS count={count}";

    private static string ChannelArgs(string name, string kind, string? topic, long position, string? categoryName, long categoryPosition, bool anonymous, bool discoverable, bool archived)
        => $"name={Uri.EscapeDataString(name)} kind={kind}"
           + (topic is null ? "" : $" topic={Uri.EscapeDataString(topic)}")
           + $" pos={position} catpos={categoryPosition}"
           + (categoryName is null ? "" : $" category={Uri.EscapeDataString(categoryName)}")
           + $" anon={(anonymous ? 1 : 0)} disc={(discoverable ? 1 : 0)}"
           + $" archived={(archived ? 1 : 0)}";

    public static string ChannelRow(string name, string kind, string? topic, long position, string? categoryName, long categoryPosition, bool anonymous, bool discoverable, bool archived)
        => $"CHANNEL_ROW {ChannelArgs(name, kind, topic, position, categoryName, categoryPosition, anonymous, discoverable, archived)}";

    public static string ChannelEvent(string name, string kind, string? topic, long position, string? categoryName, long categoryPosition, bool anonymous, bool discoverable, bool archived)
        => $"CHANNEL {ChannelArgs(name, kind, topic, position, categoryName, categoryPosition, anonymous, discoverable, archived)}";

    /// <summary>Moderation-completion lines. AUDIT_ROW detail/room/target
    /// omitted when null; ok always 0|1.</summary>
    public static string Purged(string room, long count, string actor)
        => $"PURGED room={Uri.EscapeDataString(room)} count={count} by={Uri.EscapeDataString(actor)}";

    /// <summary>Cluster relocation (clustering_20260930): "your room lives
    /// on another node — relocate the whole connection there". room is
    /// escaped per house style; the node URL rides RAW — the client uses
    /// it verbatim and never URL-decodes node=, and ':/' are line-safe
    /// (no spaces) in the k=v grammar.</summary>
    public static string Home(string room, string nodeUrl)
        => $"HOME room={Uri.EscapeDataString(room)} node={nodeUrl}";

    public static string AuditReply(int count) => $"AUDIT count={count}";

    public static string Account(long userId, bool disabled)
        => $"ACCOUNT user={userId} disabled={(disabled ? 1 : 0)}";

    public static string AuditRow(long id, string? actorName, string action, string? room, string? target, string? detail, bool ok, long createdMs)
        => $"AUDIT_ROW id={id}"
           + (actorName is null ? "" : $" actor={Uri.EscapeDataString(actorName)}")
           + $" action={Uri.EscapeDataString(action)}"
           + (room is null ? "" : $" room={Uri.EscapeDataString(room)}")
           + (target is null ? "" : $" target={Uri.EscapeDataString(target)}")
           + (detail is null ? "" : $" detail={Uri.EscapeDataString(detail)}")
           + $" ok={(ok ? 1 : 0)} ts={createdMs}";

    /// <summary>INVITE_LIST header; the count of INVITE lines that follow.</summary>
    public static string Invites(int count) => $"INVITES count={count}";

    public static string Join(string room, string? name = null)
        => name is null ? $"JOIN {room}" : $"JOIN {room} name={Uri.EscapeDataString(name)}";

    public static string Auth(string token) => $"AUTH {token}";

    // Client→server identity builders (kept for golden-transcript symmetry
    // with @qord/protocol; the server parses, never builds, these).
    public static string Claim(string invite, string name, string room, string? discriminator = null)
        => $"CLAIM invite={invite} name={Uri.EscapeDataString(name)} room={Uri.EscapeDataString(room)}"
           + (discriminator is null ? "" : $" discrim={discriminator}");

    public static string InviteMint(string room, long uses, long? expiresMs = null)
        => $"INVITE_MINT room={Uri.EscapeDataString(room)} uses={uses}"
           + (expiresMs is null ? "" : $" expires_ms={expiresMs}");

    public static string InviteList() => "INVITE_LIST";

    public static string InviteRevoke(string token) => $"INVITE_REVOKE token={token}";

    public static string SessionRevoke(string token) => $"SESSION_REVOKE token={token}";
    public static string RoleSet(long userId, string role) => $"ROLE_SET user={userId} role={role}";
    public static string Role(long userId, string role) => $"ROLE user={userId} role={role}";

    // Moderation verbs (moderation-core_20260929). user= carries an account
    // id, or a room-member NAME for anonymous kicks; optional args are
    // omitted when null (INVITE expires_ms precedent).
    public static string Kick(string escapedRoom, string user) => $"KICK room={escapedRoom} user={user}";
    public static string Ban(string escapedRoom, string user, long? expiresMs = null, string? escapedReason = null)
    {
        var line = $"BAN room={escapedRoom} user={user}";
        if (expiresMs is { } e)
            line += $" expires_ms={e}";
        if (!string.IsNullOrEmpty(escapedReason))
            line += $" reason={escapedReason}";
        return line;
    }
    public static string Unban(string escapedRoom, string user) => $"UNBAN room={escapedRoom} user={user}";
    public static string Mute(string escapedRoom, string user, long? expiresMs = null)
        => expiresMs is { } e ? $"MUTE room={escapedRoom} user={user} expires_ms={e}" : $"MUTE room={escapedRoom} user={user}";
    public static string Unmute(string escapedRoom, string user) => $"UNMUTE room={escapedRoom} user={user}";
    public static string MsgDel(long messageId) => $"MSGDEL msg={messageId}";
    public static string BanList(string escapedRoom) => $"BANLIST room={escapedRoom}";

    public static string Kicked(string escapedRoom, string user, string escapedBy)
        => $"KICKED room={escapedRoom} user={user} by={escapedBy}";
    public static string Bans(int count) => $"BANS count={count}";
    public static string BanRow(long user, string? escapedReason, long? expiresMs, string? escapedCreatedBy)
    {
        var line = $"BAN_ROW user={user}";
        if (!string.IsNullOrEmpty(escapedReason))
            line += $" reason={escapedReason}";
        if (expiresMs is { } e)
            line += $" expires_ms={e}";
        if (!string.IsNullOrEmpty(escapedCreatedBy))
            line += $" created_by={escapedCreatedBy}";
        return line;
    }
    public static string MsgDelLine(long messageId) => $"MSGDEL msg={messageId}";

    public static string React(string room, long messageId, string emoji)
        => $"REACT room={Uri.EscapeDataString(room)} msg={messageId} emoji={Uri.EscapeDataString(emoji)}";

    public static string Unreact(string room, long messageId, string emoji)
        => $"UNREACT room={Uri.EscapeDataString(room)} msg={messageId} emoji={Uri.EscapeDataString(emoji)}";

    public static string Reacted(long messageId, long userId, string name, string emoji, int count)
        => $"REACTED msg={messageId} user={userId} name={Uri.EscapeDataString(name)}"
           + $" emoji={Uri.EscapeDataString(emoji)} count={count}";

    public static string Unreacted(long messageId, long userId, string name, string emoji, int count)
        => $"UNREACTED msg={messageId} user={userId} name={Uri.EscapeDataString(name)}"
           + $" emoji={Uri.EscapeDataString(emoji)} count={count}";

    /// <summary>History-replay aggregate row: names escape individually and
    /// join with RAW commas (MEMBERS precedent — a comma inside a name
    /// escapes to %2C and survives the client's split).</summary>
    public static string Reactions(long messageId, string emoji, int count, IReadOnlyCollection<string> names)
        => $"REACTIONS msg={messageId} emoji={Uri.EscapeDataString(emoji)} count={count}"
           + $" names={string.Join(",", names.Select(Uri.EscapeDataString))}";

    public static string BotMint(string name, string room)
        => $"BOT_MINT name={Uri.EscapeDataString(name)} room={Uri.EscapeDataString(room)}";

    public static string BotList() => "BOT_LIST";

    public static string BotRevoke(long id) => $"BOT_REVOKE id={id}";

    public static string Publish(byte sid, SfuMedia media, int? rung = null, string? kind = null)
        => $"PUBLISH {sid} {MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    public static string Unpublish(byte sid) => $"UNPUBLISH {sid}";

    public static string Subscribe(byte sid, RungSelection rung = RungSelection.Auto)
        => rung == RungSelection.Auto ? $"SUBSCRIBE {sid} rung=auto" : $"SUBSCRIBE {sid} rung={(int)rung}";

    public static string Unsubscribe(byte sid) => $"UNSUBSCRIBE {sid}";

    public static string Keyframe(byte sid, uint frameId)
        => $"KEYFRAME sid={sid} frame_id={frameId}";

    public static string KeyframeReq(byte sid, string requester)
        => $"KEYFRAMEREQ sid={sid} name={Uri.EscapeDataString(requester)}";

    /// <summary>QOV file header for a rung (QOV-S §2.1 CONFIG), base64
    /// because the control channel is text-only.</summary>
    public static string Config(byte sid, string base64)
        => $"CONFIG sid={sid} data={base64}";

    /// <summary>Merged receiver report; numbers in invariant culture,
    /// loss/buf trimmed to at most two decimals.</summary>
    public static string Report(byte sid, double loss, ulong rttUs, double bufMs)
        => $"REPORT sid={sid} loss={loss.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)} rtt={rttUs} buf={bufMs.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture)}";

    public static string Msg(string text) => $"MSG text={Uri.EscapeDataString(text)}";

    public static string TokenReply(string token) => $"TOKEN token={token}";

    public static string Published(string name, byte sid, SfuMedia media, int? rung, string? kind = null)
        => $"PUBLISHED name={Uri.EscapeDataString(name)} sid={sid} media={MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    public static string Unpublished(string name, byte sid, SfuMedia media, int? rung, string? kind = null)
        => $"UNPUBLISHED name={Uri.EscapeDataString(name)} sid={sid} media={MediaName(media)}{RungSuffix(rung)}{KindSuffix(kind)}";

    private static string RungSuffix(int? rung) => rung is null ? "" : $" rung={rung}";

    private static string KindSuffix(string? kind) => kind is null ? "" : $" kind={kind}";

    /// <summary>Subscriber-count change for a sid, sent to its publisher
    /// (M3: the screen tile shows 👁 N).</summary>
    public static string Viewers(byte sid, int count)
        => $"VIEWERS sid={sid} count={count}";

    /// <summary>Recording lifecycle event (m4-vod-selfhost_20260922):
    /// relayed to the whole room on RECORD_START/RECORD_STOP and on
    /// auto-finalize. <paramref name="state"/> is started|stopped.</summary>
    public static string Recording(long recId, byte sid, string state)
        => $"RECORDING rec={recId} sid={sid} state={state}";

    // Client → server recording verb builders (golden-tested mirror of the
    // TS Verbs.recordStart/recordStop/recordings).

    public static string RecordStart(byte sid)
        => $"RECORD_START sid={sid}";

    public static string RecordStop(byte sid)
        => $"RECORD_STOP sid={sid}";

    public static string Recordings(string escapedRoom)
        => $"RECORDINGS room={escapedRoom}";

    /// <summary>Session client verbs (recording-mixing_20260924): admin
    /// open/close of a room recording session plus the member listing.</summary>
    public static string SessionStart(string escapedRoom)
        => $"SESSION_START room={escapedRoom}";

    public static string SessionStop(string escapedRoom)
        => $"SESSION_STOP room={escapedRoom}";

    public static string Sessions(string escapedRoom)
        => $"SESSIONS room={escapedRoom}";

    /// <summary>Watch-together (watch-together_20260924): presenter-locked
    /// sync of one room recording. WATCH is the room broadcast (pos/state/
    /// server at= stamp for drift correction); WATCH_STOP ends it; the
    /// handover announces the new controller. (Golden-tested mirror of the
    /// TS 'watch'/'watchStop' events.)</summary>
    public static string WatchStart(long recId)
        => $"WATCH_START rec={recId}";

    public static string WatchTs(long posMs, bool playing)
        => $"WATCH_TS pos={posMs} state={(playing ? "playing" : "paused")}";

    public static string WatchStop()
        => "WATCH_STOP";

    public static string WatchTake(string escapedName)
        => $"WATCH_TAKE to={escapedName}";

    public static string WatchLine(long recId, long posMs, string state, string escapedBy, long atMs)
        => $"WATCH rec={recId} pos={posMs} state={state} by={escapedBy} at={atMs}";

    public static string WatchTakenLine(string escapedBy, long atMs)
        => $"WATCH_TAKEN by={escapedBy} at={atMs}";

    public static string WatchStopLine(long recId)
        => $"WATCH_STOP rec={recId}";

    /// <summary>RECORDINGS listing: count line then one RECORDING_ROW per
    /// recording (own verb so a stateless parser can tell rows from the
    /// RECORDING broadcast, mirroring INVITES/INVITE). ended_ms=0 while
    /// still recording; publisher is the URL-escaped name#discrim label.</summary>
    public static string RecordingsCount(int count)
        => $"RECORDINGS count={count}";

    public static string RecordingRow(long recId, string escapedRoom, string escapedPublisher,
        long startedMs, long endedMs, long sizeBytes, string state, long sessionId = 0)
        => $"RECORDING_ROW rec={recId} room={escapedRoom} publisher={escapedPublisher} started_ms={startedMs} ended_ms={endedMs} size={sizeBytes} state={state} sess={sessionId}";

    /// <summary>Recording sessions (recording-mixing_20260924): SESSION_*
    /// replies/broadcast + listing rows. SESSION_STARTED/STOPPED are direct
    /// replies (deterministic, sent before any fire-and-forget relay); the
    /// SESSION broadcast mirrors RECORDING (whole room, sender included).
    /// ended_ms=0 while the session is live; recordings= is the track
    /// count. (Golden-tested mirror of the TS session events.)</summary>
    public static string SessionStarted(long sessId, string escapedRoom, int recorded)
        => $"SESSION_STARTED sess={sessId} room={escapedRoom} recorded={recorded}";

    public static string SessionStopped(long sessId, string escapedRoom)
        => $"SESSION_STOPPED sess={sessId} room={escapedRoom}";

    public static string Session(long sessId, string escapedRoom, string state)
        => $"SESSION sess={sessId} room={escapedRoom} state={state}";

    public static string SessionsCount(int count)
        => $"SESSIONS count={count}";

    public static string SessionRow(long sessId, string escapedRoom, long startedMs, long endedMs,
        int recordings, string state)
        => $"SESSION_ROW sess={sessId} room={escapedRoom} started_ms={startedMs} ended_ms={endedMs} recordings={recordings} state={state}";

    /// <summary>Clip lifecycle event (vod-completion_20260923): relayed to
    /// the recording's room when a clip is minted (HTTP upload) or deleted.
    /// Additive — mirrors RECORDING; <paramref name="state"/> is
    /// minted|deleted. (Golden-tested mirror of the TS 'clip' event.)</summary>
    public static string Clip(long clipId, long recId, string state)
        => $"CLIP clip={clipId} rec={recId} state={state}";

    /// <summary>Search replies (message-search_20260923): a count line then
    /// one SEARCH_ROW per hit, best-first. Own verbs so a stateless parser
    /// can tell rows from the count (RECORDINGS/RECORDING_ROW precedent).
    /// (Golden-tested mirror of the TS 'searched'/'searchRow' events.)</summary>
    public static string Searched(int count)
        => $"SEARCHED count={count}";

    public static string SearchRow(long msgId, string escapedRoom, string escapedFrom, long tsMs, string escapedText)
        => $"SEARCH_ROW msg={msgId} room={escapedRoom} from={escapedFrom} ts={tsMs} text={escapedText}";

    /// <summary>Per-channel permissions (channel-permissions_20260923). The
    /// SETTINGS line serves double duty: reply to a read AND the change
    /// broadcast (identical shape — clients treat it as current state).
    /// (Golden-tested mirror of the TS 'settings' event.)</summary>
    public static string SettingsReply(string escapedRoom, string postMin, string voiceMin, string you,
        long slowmodeSeconds = 0)
        => $"SETTINGS room={escapedRoom} post_min={postMin} voice_min={voiceMin} you={you} slowmode_s={slowmodeSeconds}";

    /// <summary>Per-room role grant broadcast. (Golden-tested mirror of the
    /// TS 'roomRole' event.)</summary>
    public static string RoomRoleLine(string escapedRoom, long userId, string role)
        => $"ROOM_ROLE room={escapedRoom} user={userId} role={role}";

    public static string RoomRolesCount(int count)
        => $"ROOM_ROLES count={count}";

    public static string RoomRoleRow(long userId, string escapedName, string role)
        => $"ROOM_ROLE_ROW user={userId} name={escapedName} role={role}";

    /// <summary>Existing publications, "name:sid:media" entries comma-joined
    /// (name escaped; sid/media contain no separators). Backfill line.</summary>
    public static string Pubs(IEnumerable<(string Name, byte Sid, SfuMedia Media, int? Rung, string? Kind)> publications)
    {
        // Entry: name:sid:media, name:sid:media:rung (rung only for video),
        // plus :kind when the publication carries one (M3 screens).
        var entries = publications
            .Select(p => $"{Uri.EscapeDataString(p.Name)}:{p.Sid}:{SfuLines.MediaName(p.Media)}"
                + (p.Rung is null ? "" : $":{p.Rung}")
                + (p.Kind is null ? "" : $":{p.Kind}"))
            .ToList();
        // An empty list must stay grammatical: bare "PUBS" (the k=v grammar
        // rejects empty values). A non-empty list always has entries=.
        return entries.Count == 0 ? "PUBS" : $"PUBS entries={string.Join(",", entries)}";
    }

    /// <summary>All current members, escaped and comma-joined.</summary>
    public static string Members(IEnumerable<string> names)
        => $"MEMBERS names={string.Join(",", names.Select(Uri.EscapeDataString))}";

    public static string Presence(string name, bool muted, bool deafened)
        => $"PRESENCE name={Uri.EscapeDataString(name)} muted={(muted ? "true" : "false")} deafened={(deafened ? "true" : "false")}";

    public static string Speaking(string name, bool on)
        => $"SPEAKING name={Uri.EscapeDataString(name)} state={(on ? "on" : "off")}";

    public static string Bye() => "BYE";

    public static string Pong(ulong micros) => $"PONG t={micros}";

    public static string Chat(string from, long tsMs, string text, long? userId = null,
        long? id = null, bool deleted = false, long editedMs = 0)
        => $"MSG from={Uri.EscapeDataString(from)} ts={tsMs} text={Uri.EscapeDataString(text)}"
           + (userId is null ? "" : $" user={userId}")
           + (id is null ? "" : $" id={id}")
           + (deleted ? " deleted=1" : "")
           + (editedMs > 0 ? $" edited_ms={editedMs}" : "");

    /// <summary>Client edit verb (message-editing_20261005): author-only on
    /// the wire; text rides URL-escaped like every text arg.</summary>
    public static string MsgEdit(string room, long msg, string text)
        => $"MSGEDIT room={Uri.EscapeDataString(room)} msg={msg} text={Uri.EscapeDataString(text)}";

    /// <summary>Client composition signal (typing-indicators_20261005).</summary>
    public static string Typing(string room)
        => $"TYPING room={Uri.EscapeDataString(room)}";

    /// <summary>The room-wide relay: identity rides additively — user=
    /// only for claimed accounts; anonymous typers carry their name=.</summary>
    public static string TypingRelay(string room, long? userId, string name)
        => $"TYPING room={Uri.EscapeDataString(room)}"
           + (userId is null ? "" : $" user={userId}")
           + $" name={Uri.EscapeDataString(name)}";

    /// <summary>Room-wide edit broadcast: the author + server-stamped time
    /// ride every copy, so stateless clients converge (REACTED precedent —
    /// the author's own relay copy included).</summary>
    public static string MsgEdited(long msg, long userId, string name, string text, long editedMs)
        => $"MSGEDITED msg={msg} user={userId} name={Uri.EscapeDataString(name)}"
           + $" text={Uri.EscapeDataString(text)} edited_ms={editedMs}";

    /// <summary>Cross-channel unread (chat-notifications_20261005): relayed
    /// to other-room standing members after a MSG broadcast — a content-free
    /// pointer. `user=` names the SENDER (claimed senders only); the
    /// `mentioned=` flag was computed per RECIPIENT server-side.</summary>
    public static string Activity(string room, long? userId, string name, bool mentioned)
        => $"ACTIVITY room={Uri.EscapeDataString(room)}"
           + $" name={Uri.EscapeDataString(name)}"
           + (userId is null ? "" : $" user={userId}")
           + $" mentioned={(mentioned ? "1" : "0")}";

    /// <summary>Page-before history request (history-pagination_20261005);
    /// limit optional — server default 50, clamp 100.</summary>
    public static string History(string room, long before, int? limit)
        => $"HISTORY room={Uri.EscapeDataString(room)} before={before}"
           + (limit is null ? "" : $" limit={limit}");

    /// <summary>Closes every HISTORY reply: OK precedes the MSG burst, this
    /// terminator follows it. remaining=1 means even older messages exist.</summary>
    public static string HistoryDone(string room, int count, bool remaining)
        => $"HISTORY_DONE room={Uri.EscapeDataString(room)} count={count} remaining={(remaining ? "1" : "0")}";

    /// <summary>Server-wide roster request (presence-status_20261005);
    /// authenticated sessions only. Reply: ROSTER count=N + ROSTER_ROW rows.</summary>
    public static string Roster() => "ROSTER";

    public static string RosterSet(string state) => $"ROSTER_SET state={state}";

    public static string RosterCount(int count) => $"ROSTER count={count}";

    /// <summary>Doubles as the live transition broadcast: state=offline
    /// removes the account. bot=1 rides additively (JOINED precedent).</summary>
    public static string RosterRow(long userId, string name, string state, bool bot)
        => $"ROSTER_ROW user={userId} name={Uri.EscapeDataString(name)} state={state}"
           + (bot ? " bot=1" : "");

    public static string MediaName(SfuMedia media) => media switch
    {
        SfuMedia.Video => "video",
        SfuMedia.Audio => "audio",
        _ => throw new ArgumentOutOfRangeException(nameof(media), media, null),
    };
}

/// <summary>Parsed SUBSCRIBE: stream id plus rung selection (default auto).</summary>
public readonly struct SubscribeRequest
{
    public byte Sid { get; init; }
    public RungSelection Rung { get; init; }
}

/// <summary>Typed parsers for the SFU verb set. Structural rules the generic
/// layer cannot know (how many positionals a verb takes, which keys are legal)
/// live here.</summary>
public static class SfuJoin
{
    public static (string Room, string? Name) Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Join)
            throw new ControlLineFormatException($"not a JOIN line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("JOIN requires exactly one room name");

        string? name = null;
        if (line.Args.TryGetValue("name", out var raw))
        {
            if (raw.Length == 0)
                throw new ControlLineFormatException("JOIN name must not be empty");
            name = raw;
        }
        return (line.Positional[0], name);
    }
}

public static class SfuAuth
{
    public static string Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Auth)
            throw new ControlLineFormatException($"not an AUTH line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("AUTH requires exactly one token");
        return line.Positional[0];
    }
}

/// <summary>Parsed CLAIM: an invite (or the bootstrap token) claimed into an
/// account. Discriminator is optional — omitted means server auto-assign.</summary>
public sealed record ClaimRequest(string Invite, string Name, string Room, string? Discriminator);

public static class SfuClaim
{
    public const int MaxNameLength = 32;

    public static ClaimRequest Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Claim)
            throw new ControlLineFormatException($"not a CLAIM line: '{line.Verb}'");

        var invite = RequireArg(line, "invite");
        var name = Uri.UnescapeDataString(RequireArg(line, "name"));
        if (name.Length == 0)
            throw new ControlLineFormatException("CLAIM name must not be empty");
        if (name.Length > MaxNameLength)
            throw new ControlLineFormatException($"CLAIM name exceeds {MaxNameLength} chars");
        var room = Uri.UnescapeDataString(RequireArg(line, "room"));

        string? discriminator = null;
        if (line.Args.TryGetValue("discrim", out var raw))
        {
            if (raw.Length != 4 || !raw.All(char.IsAsciiDigit) || raw == "0000")
                throw new ControlLineFormatException("CLAIM discrim must be four digits, not 0000");
            discriminator = raw;
        }

        return new ClaimRequest(invite, name, room, discriminator);
    }

    private static string RequireArg(ControlLine line, string key)
    {
        if (!line.Args.TryGetValue(key, out var value) || value.Length == 0)
            throw new ControlLineFormatException($"CLAIM requires {key}=");
        return value;
    }
}

/// <summary>Parsed INVITE_MINT (admin): room, use count (−1 = unlimited),
/// optional expiry in Unix ms.</summary>
public sealed record InviteMintRequest(string Room, long MaxUses, long? ExpiresMs);

public static class SfuInviteMint
{
    public static InviteMintRequest Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.InviteMint)
            throw new ControlLineFormatException($"not an INVITE_MINT line: '{line.Verb}'");

        var room = Uri.UnescapeDataString(RequireArg(line, "room"));
        var uses = long.Parse(RequireArg(line, "uses"));
        if (uses == 0 || uses < -1)
            throw new ControlLineFormatException("INVITE_MINT uses must be -1 (unlimited) or positive");

        long? expiresMs = null;
        if (line.Args.TryGetValue("expires_ms", out var raw))
            expiresMs = long.Parse(raw);

        return new InviteMintRequest(room, uses, expiresMs);
    }

    private static string RequireArg(ControlLine line, string key)
    {
        if (!line.Args.TryGetValue(key, out var value) || value.Length == 0)
            throw new ControlLineFormatException($"INVITE_MINT requires {key}=");
        return value;
    }
}

/// <summary>Parsed BOT_MINT (admin): the bot's display name and its one fixed
/// room. The name honors CLAIM's 32-char cap so participant lists stay
/// uniform.</summary>
public sealed record BotMintRequest(string Name, string Room);

public static class SfuBotMint
{
    public static BotMintRequest Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.BotMint)
            throw new ControlLineFormatException($"not a BOT_MINT line: '{line.Verb}'");

        var name = Uri.UnescapeDataString(RequireArg(line, "name"));
        if (name.Length == 0)
            throw new ControlLineFormatException("BOT_MINT name must not be empty");
        if (name.Length > SfuClaim.MaxNameLength)
            throw new ControlLineFormatException($"BOT_MINT name exceeds {SfuClaim.MaxNameLength} chars");
        var room = Uri.UnescapeDataString(RequireArg(line, "room"));

        return new BotMintRequest(name, room);
    }

    private static string RequireArg(ControlLine line, string key)
    {
        if (!line.Args.TryGetValue(key, out var value) || value.Length == 0)
            throw new ControlLineFormatException($"BOT_MINT requires {key}=");
        return value;
    }
}

public static class SfuSubscribe
{
    public static SubscribeRequest Parse(ControlLine line)
    {
        if (line.Verb != SfuVerbs.Subscribe)
            throw new ControlLineFormatException($"not a SUBSCRIBE line: '{line.Verb}'");
        if (line.Positional.Count != 1)
            throw new ControlLineFormatException("SUBSCRIBE requires exactly one sid");
        if (!byte.TryParse(line.Positional[0], out var sid))
            throw new ControlLineFormatException($"SUBSCRIBE sid '{line.Positional[0]}' is not a byte");

        var rung = RungSelection.Auto;
        if (line.Args.TryGetValue("rung", out var raw))
        {
            rung = raw switch
            {
                "auto" => RungSelection.Auto,
                "1" => RungSelection.Rung1,
                "2" => RungSelection.Rung2,
                "3" => RungSelection.Rung3,
                _ => throw new ControlLineFormatException($"SUBSCRIBE rung '{raw}' is not auto|1|2|3"),
            };
        }

        return new SubscribeRequest { Sid = sid, Rung = rung };
    }
}
