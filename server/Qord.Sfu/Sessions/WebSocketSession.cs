using System.Net.WebSockets;
using Qord.Sfu.Auth;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Qord.Sfu.Protocol;
using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>
/// One WebSocket connection: text frames carry control lines, binary frames
/// carry media envelopes. Fan-out is envelope-copy only — the SFU reads the
/// 20-byte QOVP header, never the payload (handoff §2).
/// WebSocket message boundaries do the carrier's framing, so the control
/// reader splits on '\n' and the media path treats one binary message as one
/// envelope; a Pipelines line reader returns for a raw-TCP/datagram carrier.
/// </summary>
public sealed partial class WebSocketSession : ISfuSession, IAsyncDisposable
{
    private readonly WebSocket _socket;
    private readonly ITokenStore _tokens;
    private readonly IChatStore _chat;
    private readonly RoomRegistry _rooms;
    private readonly IIdentityStores _identity;
    private readonly Recordings.RecordingManager? _recordings;
    private readonly Rooms.WatchRegistry? _watches;
    private readonly IRoomAccessStore? _roomAccess;
    private readonly IReactionStore? _reactions;
    private readonly IChannelStore? _channels;
    private readonly IAuditStore? _audit;
    private readonly ClusterRuntime? _cluster;
    private readonly PresenceRegistry? _presence;

    /// <summary>The reactable emoji set (reactions_20260929): the quick
    /// palette bounds the spam surface — a user can hold at most one
    /// reaction per emoji per message, so ≤ 6 distinct REACTs each.
    /// Literals must match the client's REACTION_PALETTE byte for byte.</summary>
    private static readonly HashSet<string> ReactionPalette = new()
    {
        "👍", "❤️", "😂", "😮", "😢", "🎉",
    };

    /// <summary>The admin verbs whose outcome is audit-logged
    /// (moderation-completion_20260930): success AND refusal. Reads
    /// (INVITE_LIST/BANLIST/CHANNELS/ROOM_ROLES/AUDIT…) are not actions.
    /// The capture seam lives in HandleControlAsync.</summary>
    private static readonly HashSet<string> AuditedVerbs = new()
    {
        "KICK", "BAN", "UNBAN", "MUTE", "UNMUTE", "MSGDEL", "ROLE_SET",
        "INVITE_MINT", "INVITE_REVOKE", "BOT_MINT", "BOT_REVOKE",
        "CHANNEL_CREATE", "CHANNEL_UPDATE", "CHANNEL_ARCHIVE",
        "CHANNEL_UNARCHIVE", "CATEGORY_CREATE", "CATEGORY_UPDATE",
        "CATEGORY_DELETE", "PURGE", "ACCOUNT_DISABLE", "ACCOUNT_ENABLE",
        "SETTINGS_SET", "ROOM_ROLE",
    };
    private DateTimeOffset _lastTyping = DateTimeOffset.MinValue;
    private readonly SemaphoreSlim _sendGate = new(1, 1);
    private readonly byte[] _recvBuffer = new byte[128 * 1024];

    /// <summary>Hard cap for one WebSocket message (text line or media
    /// envelope). Stream mode allows larger packets than datagram mode, but
    /// 4 MiB is far above anything QOV-S produces; beyond this the message is
    /// dropped instead of buffering without bound.</summary>
    private const int MaxMessageBytes = 4 * 1024 * 1024;

    private DateTimeOffset _lastKeyframeReq = DateTimeOffset.MinValue;

    /// <summary>When non-null, every reply line this verb produces is
    /// captured — the audit seam reads the first one as the outcome
    /// (moderation-completion_20260930).</summary>
    private List<string>? _auditCapture;

    /// <summary>Real QOV headers are 24/32 bytes; 8 KiB of base64 is a
    /// generous ceiling that still blocks memory-amplification abuse.</summary>
    private const int MaxConfigDataChars = 8192;

    public WebSocketSession(WebSocket socket, ITokenStore tokens, IChatStore chat, RoomRegistry rooms,
        IIdentityStores identity, Recordings.RecordingManager? recordings = null,
        IRoomAccessStore? roomAccess = null, Rooms.WatchRegistry? watches = null,
        IReactionStore? reactions = null, IChannelStore? channels = null, IAuditStore? audit = null,
        ClusterRuntime? cluster = null, PresenceRegistry? presence = null)
    {
        _socket = socket;
        _tokens = tokens;
        _chat = chat;
        _rooms = rooms;
        _identity = identity;
        _recordings = recordings;
        _roomAccess = roomAccess;
        _watches = watches;
        _reactions = reactions;
        _channels = channels;
        _audit = audit;
        _cluster = cluster;
        _presence = presence;
        Name = "anon";
        ConnectionId = Guid.NewGuid().ToString("N");
    }

    /** Stable per-connection identity for the watch presenter lock — the
     * same ACCOUNT may hold several connections (reload!), and ending a
     * watch because one of them closed would be wrong. */
    public string ConnectionId { get; }

    public string Name { get; set; }

    public string? RoomName { get; set; }

    /// <summary>Set by the ROSTER request — live transitions broadcast only
    /// to subscribed sessions (presence-status_20261005).</summary>
    public bool WantsRoster { get; private set; }

    public bool Joined { get; private set; }

    public bool Authenticated { get; private set; }

    /// <summary>The claimed account on this connection; null until CLAIM or a
    /// session AUTH resolves one (anonymous legacy sessions stay null).</summary>
    public QordUser? User { get; private set; }

    public async Task RunAsync(CancellationToken ct = default)
    {
        try
        {
            while (!ct.IsCancellationRequested && _socket.State == WebSocketState.Open)
            {
                var (type, message) = await ReceiveMessageAsync(ct);
                if (type == WebSocketMessageType.Close)
                    break;
                if (message is null)
                    continue; // oversized message was dropped

                if (type == WebSocketMessageType.Text)
                    await HandleTextAsync(message.Value, ct);
                else
                    await HandleBinaryAsync(message.Value);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // host shutdown — fall through to cleanup
        }
        catch (WebSocketException)
        {
            // abrupt client disconnect — fall through to cleanup
        }
        finally
        {
            // Same in-place teardown as LEAVE and archive kicks (BYE, abrupt
            // disconnect, host shutdown alike). Presence: the account's
            // socket count drops — offline broadcasts on the last one.
            await LeaveCurrentRoomAsync(CancellationToken.None);
            if (_presence is not null && User is not null && User.Id != 0)
                await _presence.OfflineAsync(User.Id, this);
        }
    }

    /// <summary>Reads one complete WebSocket message, accumulating across
    /// receives until EndOfMessage (a single ReceiveAsync may return only a
    /// fragment of the message). Returns null when the message exceeded
    /// <see cref="MaxMessageBytes"/>.</summary>
    private async ValueTask<(WebSocketMessageType Type, ArraySegment<byte>? Message)> ReceiveMessageAsync(CancellationToken ct)
    {
        var message = new MemoryStream();
        while (true)
        {
            var result = await _socket.ReceiveAsync(new ArraySegment<byte>(_recvBuffer), ct);
            if (result.MessageType == WebSocketMessageType.Close)
                return (WebSocketMessageType.Close, null);

            if (message.Length + result.Count > MaxMessageBytes)
                return (result.MessageType, null); // drop oversized message, keep the session

            message.Write(_recvBuffer, 0, result.Count);
            if (result.EndOfMessage)
                return (result.MessageType, new ArraySegment<byte>(message.GetBuffer(), 0, (int)message.Length));
        }
    }

    private async ValueTask HandleTextAsync(ArraySegment<byte> segment, CancellationToken ct)
    {
        var text = System.Text.Encoding.UTF8.GetString(segment.Array!, segment.Offset, segment.Count);
        foreach (var rawLine in text.Split('\n'))
        {
            var line = rawLine.TrimEnd('\r');
            if (line.Length == 0)
                continue;
            await HandleControlAsync(line, ct);
        }
    }

    private async ValueTask HandleControlAsync(string line, CancellationToken ct)
    {
        ControlLine control;
        try
        {
            control = ControlLine.Parse(line);
        }
        catch (ControlLineFormatException ex)
        {
            await SendLineAsync(SfuLines.Error($"bad line: {ex.Message}"), ct);
            return;
        }

        // Audit seam (moderation-completion_20260930): admin verbs record
        // their OUTCOME — the first reply line decides success vs refusal
        // (replies are already flushed by the time this runs, so auditing
        // never delays or blocks them). Best-effort: an audit failure must
        // not break the action or the socket.
        var auditVerb = _audit is not null && AuditedVerbs.Contains(control.Verb);
        List<string>? capture = null;
        if (auditVerb)
            _auditCapture = capture = new List<string>();

        try
        {
            await RouteControlAsync(control, ct);
        }
        catch (Exception ex) when (ex is InvalidOperationException or ControlLineFormatException
                                   or ArgumentException or KeyNotFoundException
                                   or FormatException or OverflowException)
        {
            // Bad arg values (int.Parse etc.) are ERRs like missing args —
            // never a reason to drop the session.
            await SendLineAsync(SfuLines.Error(ex.Message), ct);
        }
        catch (Exception ex) when (ex is StorageConflictException || StorageConflicts.IsStorageError(ex))
        {
            // Storage conflicts (e.g. the UNIQUE(name, discrim) race between
            // concurrent claims) are ERRs too — raw SQL text stays server-side.
            // The neutral seam (storage-providers_20260929) keeps provider
            // packages out of this file.
            await SendLineAsync(SfuLines.Error("conflict, try again"), ct);
        }
        finally
        {
            if (capture is not null)
            {
                _auditCapture = null;
                var first = capture.Count > 0 ? capture[0] : "ERR no reply";
                var ok = !first.StartsWith("ERR", StringComparison.Ordinal);
                try
                {
                    _audit!.Append(
                        User?.Id,
                        User is null ? null : $"{User.Name}#{User.Discriminator}",
                        control.Verb,
                        control.Args.TryGetValue("room", out var roomArg) ? Uri.UnescapeDataString(roomArg) : null,
                        control.Args.TryGetValue("user", out var userArg) ? Uri.UnescapeDataString(userArg) : null,
                        // The verb's own reason rides when given (BAN/PURGE/
                        // ACCOUNT_DISABLE); otherwise the reply is the record.
                        control.Args.TryGetValue("reason", out var reasonArg)
                            ? Uri.UnescapeDataString(reasonArg)
                            : capture.Count > 0 ? first : "no reply",
                        ok);
                }
                catch
                {
                    // Audit failures are swallowed by design (spec).
                }
            }
        }
    }

    private async ValueTask RouteControlAsync(ControlLine control, CancellationToken ct)
    {
        switch (control.Verb)
        {
            case SfuVerbs.Join:
                RequireNotJoined();
                var (roomName, displayName) = SfuJoin.Parse(control);
                // Explicit channels (channel-lifecycle_20260929): unknown and
                // archived rooms refuse at JOIN — the implicit-room era is
                // over. Null store = legacy permissive composition.
                // EXCEPTION: vc:<room> rooms are client-derived VOICE
                // infrastructure (voiceSession joins vc:<chatRoom> on
                // demand), not sidebar content — they join without a
                // registry row (release-cut v0.8.0 battery catch: voice
                // was dead on fresh deployments). TOKEN grants their
                // membership; INVITE_MINT still refuses them.
                if (_channels is not null && !roomName.StartsWith("vc:", StringComparison.Ordinal))
                {
                    var channel = _channels.Find(roomName);
                    if (channel is null)
                    {
                        await SendLineAsync(SfuLines.Error("no such channel"), ct);
                        break;
                    }
                    if (channel.IsArchived)
                    {
                        await SendLineAsync(SfuLines.Error("channel archived"), ct);
                        break;
                    }
                    // Entry policy (moderation-completion_20260930): locked
                    // channels (allow_anonymous=0) refuse name-only JOINs —
                    // NOTHING is authenticated at JOIN time (AUTH rides
                    // post-JOIN), so a claimed member presents their session
                    // token inline: `JOIN room name=x token=ses_…`. The token
                    // must resolve to a standing member of the channel.
                    if (!channel.IsAnonymousAllowed)
                    {
                        var joinToken = control.Args.TryGetValue("token", out var joinTokenArg)
                            ? joinTokenArg
                            : null;
                        var joinUserId = joinToken is null ? null : _identity.Sessions.Resolve(joinToken);
                        var joinAllowed = joinUserId is not null
                                          && _identity.Users.IsMember(joinUserId.Value, roomName)
                                          && !_identity.Users.IsDisabled(joinUserId.Value);
                        if (!joinAllowed)
                        {
                            await SendLineAsync(SfuLines.Error("sign in to join this channel"), ct);
                            break;
                        }
                    }
                }
                // Cluster ownership gate (clustering_20260930): a room lives
                // entirely on one node. Claiming arbitrates; a foreign owner
                // answers HOME with that node's client-reachable URL and NO
                // join happens — the client relocates and re-handshakes.
                // Null runtime = single-node: the gate never fires.
                if (_cluster is not null)
                {
                    var owner = _cluster.Claim(roomName);
                    if (owner.NodeId != _cluster.NodeId)
                    {
                        var ownerUrl = _cluster.Store.FindNode(owner.NodeId)?.PublicUrl;
                        if (ownerUrl is null)
                        {
                            await SendLineAsync(SfuLines.Error("room owned elsewhere"), ct);
                            break;
                        }
                        await SendLineAsync(SfuLines.Home(roomName, ownerUrl), ct);
                        break;
                    }
                }
                if (displayName is not null)
                    Name = displayName;
                _rooms.Join(this, roomName);
                Joined = true;
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Auth:
                RequireJoined();
                var authSessionToken = await HandleAuthAsync(control, ct);
                if (authSessionToken)
                {
                    if (_presence is not null && User is not null && User.Id != 0)
                        await _presence.OnlineAsync(User.Id, User.Name, CurrentRole() == "bot", this);
                    await SendPresenceBackfillAsync(ct);
                    var history = await ReplayHistoryAsync(ct);
                    // The burst terminator (history-pagination_20261005):
                    // every successful AUTH's backfill ends with
                    // HISTORY_DONE — remaining=1 when even older history
                    // exists behind the 50-message window. Old clients
                    // ignore the unknown line (additive).
                    var older = history.Count > 0
                        && (await _chat.PageBeforeAsync(RoomName!, history[0].Id, 1)).Remaining;
                    await SendLineAsync(SfuLines.HistoryDone(RoomName!, history.Count, older), ct);
                }
                break;

            case SfuVerbs.Claim:
                await HandleClaimAsync(control, ct);
                break;

            case SfuVerbs.InviteMint:
                RequireAuthenticated();
                RequireAdmin();
                var mint = SfuInviteMint.Parse(control);
                // Invites reference channels by name — minting for a
                // channel that does not exist would mint a dead link.
                if (_channels is not null && !_channels.Exists(mint.Room))
                {
                    await SendLineAsync(SfuLines.Error("no such channel"), ct);
                    break;
                }
                var mintedToken = _identity.Invites.Mint(
                    mint.Room, (int)mint.MaxUses, mint.ExpiresMs,
                    createdBy: User is null ? null : $"{User.Name}#{User.Discriminator}");
                await SendLineAsync(SfuLines.Invite(mintedToken, mint.Room, mint.MaxUses, uses: 0, mint.ExpiresMs), ct);
                break;

            case SfuVerbs.InviteList:
                RequireAuthenticated();
                RequireAdmin();
                var invites = _identity.Invites.List();
                await SendLineAsync(SfuLines.Invites(invites.Count), ct);
                foreach (var invite in invites)
                    await SendLineAsync(SfuLines.Invite(
                        invite.Token, invite.Room, invite.MaxUses, invite.Uses, invite.ExpiresMs, invite.IsRevoked), ct);
                break;

            case SfuVerbs.InviteRevoke:
                RequireAuthenticated();
                RequireAdmin();
                var revokeToken = RequireArg(control, "token");
                if (!_identity.Invites.Revoke(revokeToken))
                    throw new ControlLineFormatException("no such live invite");
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.SessionRevoke:
                // No auth gate: possession of the session token authorizes
                // revoking it (review fix — logout must invalidate
                // server-side, not only clear the browser's storage).
                var deadToken = RequireArg(control, "token");
                if (!_identity.Sessions.Revoke(deadToken))
                    throw new ControlLineFormatException("no such live session");
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.RoleSet:
            {
                // Moderation-core_20260929: the ONE role-grant mechanism.
                // Params first (missing-arg ERR before any permission
                // check, /bots convention), then the owner-only gate.
                var roleUserId = long.Parse(RequireArg(control, "user"));
                var newRole = RequireArg(control, "role");
                if (User is not { Role: UserRoles.Owner })
                    throw new ControlLineFormatException("ROLE_SET is owner only");
                if (!UserRoles.IsGrantable(newRole))
                    throw new ControlLineFormatException("ROLE_SET grants admin|moderator|member only");
                if (roleUserId == User.Id)
                    throw new ControlLineFormatException("you cannot change your own role");
                var roleTarget = _identity.Users.Find(roleUserId)
                    ?? throw new ControlLineFormatException("no such user");
                _identity.Users.SetRole(roleTarget.Id, newRole);
                await SendLineAsync(SfuLines.Role(roleTarget.Id, newRole), ct);
                break;
            }

            case SfuVerbs.Kick:
            {
                var kickRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var kickUser = RequireArg(control, "user");
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(kickRoom);
                var by = ModeratorLabel();
                var victims = ResolveModerationTargets(kickRoom, kickUser);
                foreach (var victim in victims)
                {
                    RequireActorAboveTarget(victim);
                    if (victim.User is { } vu)
                        _identity.Users.RemoveMembership(vu.Id, kickRoom);
                }
                await SendLineAsync(SfuLines.Ok(), ct);
                // The victims read WHY they died before the abort: a direct,
                // awaited send; the room gets the relay without them.
                foreach (var victim in victims)
                    await victim.SendLineAsync(SfuLines.Kicked(kickRoom, kickUser, by), ct);
                await RoomRelay.BroadcastExceptAsync(_rooms, kickRoom, SfuLines.Kicked(kickRoom, kickUser, by), victims);
                foreach (var victim in victims)
                    await victim.CloseByModerationAsync();
                break;
            }

            case SfuVerbs.Ban:
            {
                var banRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var banUser = RequireArg(control, "user");
                var banExpires = control.Args.TryGetValue("expires_ms", out var rawExpires)
                    ? long.Parse(rawExpires)
                    : (long?)null;
                var banReason = control.Args.TryGetValue("reason", out var rawReason)
                    ? Uri.UnescapeDataString(rawReason)
                    : null;
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(banRoom);
                // Bans are ACCOUNT-scoped (anonymous-name bans are refused —
                // documented limit; entry control for them stays invites).
                if (!long.TryParse(banUser, out var banId))
                    throw new ControlLineFormatException("bans are account-scoped — give the account id");
                var banTarget = _identity.Users.Find(banId)
                    ?? throw new ControlLineFormatException("no such user");
                RequireActorAboveTargetRole(banTarget.Role, "ban");
                _identity.Mods.Add(banRoom, banTarget.Id, ModActionKind.Ban, banExpires, banReason,
                    ModeratorLabel());
                _identity.Users.RemoveMembership(banTarget.Id, banRoom);
                var by = ModeratorLabel();
                var victims = LiveAccountSessions(banRoom, banTarget.Id);
                await SendLineAsync(SfuLines.Ok(), ct);
                foreach (var victim in victims)
                    await victim.SendLineAsync(SfuLines.Kicked(banRoom, banUser, by), ct);
                await RoomRelay.BroadcastExceptAsync(_rooms, banRoom,
                    SfuLines.Kicked(banRoom, banUser, by), victims);
                foreach (var victim in victims)
                    await victim.CloseByModerationAsync();
                break;
            }

            case SfuVerbs.Unban:
            {
                var unbanRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var unbanUser = RequireArg(control, "user");
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(unbanRoom);
                if (!long.TryParse(unbanUser, out var unbanId)
                    || !_identity.Mods.Remove(unbanRoom, unbanId, ModActionKind.Ban))
                    throw new ControlLineFormatException("no such ban");
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.Mute:
            {
                var muteRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var muteUser = RequireArg(control, "user");
                var muteExpires = control.Args.TryGetValue("expires_ms", out var rawMuteExpires)
                    ? long.Parse(rawMuteExpires)
                    : (long?)null;
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(muteRoom);
                if (!long.TryParse(muteUser, out var muteId))
                    throw new ControlLineFormatException("mutes are account-scoped — give the account id");
                var muteTarget = _identity.Users.Find(muteId)
                    ?? throw new ControlLineFormatException("no such user");
                RequireActorAboveTargetRole(muteTarget.Role, "mute");
                _identity.Mods.Add(muteRoom, muteTarget.Id, ModActionKind.VoiceMute, muteExpires, null,
                    ModeratorLabel());
                await SendLineAsync(SfuLines.Ok(), ct);
                // Live media is torn down server-side — ALL of it, not just
                // audio sids: the combined camera publish carries mic audio
                // on a VIDEO sid (mixed-recordings_20260925) and envelope-
                // only forbids telling it apart from pure camera. Muted
                // means this account transmits no media.
                foreach (var victim in LiveAccountSessions(muteRoom, muteTarget.Id))
                    await victim.UnpublishAllMediaAsync();
                break;
            }

            case SfuVerbs.Unmute:
            {
                var unmuteRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var unmuteUser = RequireArg(control, "user");
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(unmuteRoom);
                if (!long.TryParse(unmuteUser, out var unmuteId)
                    || !_identity.Mods.Remove(unmuteRoom, unmuteId, ModActionKind.VoiceMute))
                    throw new ControlLineFormatException("no such mute");
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.BanList:
            {
                var banlistRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(banlistRoom);
                var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var bans = _identity.Mods.ListActive(banlistRoom, ModActionKind.Ban, nowMs);
                await SendLineAsync(SfuLines.Bans(bans.Count), ct);
                foreach (var ban in bans)
                    await SendLineAsync(SfuLines.BanRow(ban.UserId,
                        ban.Reason is null ? null : Uri.EscapeDataString(ban.Reason),
                        ban.ExpiresMs,
                        ban.CreatedBy is null ? null : Uri.EscapeDataString(ban.CreatedBy)), ct);
                break;
            }

            case SfuVerbs.BotMint:
                // Bots (bot-api_20260924): admin-gated mint; the token rides
                // the BOT reply exactly once and never again.
                RequireAuthenticated();
                RequireAdmin();
                var botReq = SfuBotMint.Parse(control);
                var (botUser, botToken) = _identity.Bots.Mint(botReq.Name, botReq.Room);
                await SendLineAsync(SfuLines.Bot(botUser.Id, botUser.Name, botUser.Discriminator, botReq.Room, botToken), ct);
                break;

            case SfuVerbs.BotList:
                RequireAuthenticated();
                RequireAdmin();
                var bots = _identity.Bots.List();
                await SendLineAsync(SfuLines.Bots(bots.Count), ct);
                foreach (var botRow in bots)
                    await SendLineAsync(SfuLines.BotRow(botRow.Id, botRow.Name, botRow.Room,
                        botRow.CreatedMs, botRow.IsRevoked), ct);
                break;

            case SfuVerbs.BotRevoke:
                RequireAuthenticated();
                RequireAdmin();
                var botId = long.Parse(RequireArg(control, "id"));
                if (!_identity.Bots.Revoke(botId))
                    throw new ControlLineFormatException("no such live bot");
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Publish:
                RequireAuthenticated();
                var pubSid = ParseSid(control);
                var media = control.Positional.Count > 1 && control.Positional[1] == "audio"
                    ? SfuMedia.Audio
                    : SfuMedia.Video;
                int? rung = null;
                if (media == SfuMedia.Video)
                {
                    rung = control.Args.TryGetValue("rung", out var rawRung)
                        ? int.Parse(rawRung)
                        : throw new ControlLineFormatException("video PUBLISH requires rung=1|2|3");
                    if (rung is not (1 or 2 or 3))
                        throw new ControlLineFormatException("supported simulcast rungs are 1|2|3");
                }
                var kind = control.Args.TryGetValue("kind", out var rawKind) ? rawKind : null;
                // Bots are voice-only (bot-api_20260924): exactly one live
                // audio sid, video refused outright — the enforcement lives
                // server-side in the dispatch, not client convention.
                if (IsBot)
                {
                    if (media == SfuMedia.Video)
                        throw new ControlLineFormatException("bots are voice-only");
                    if (Room().HasAudioPublication(this))
                        throw new ControlLineFormatException("bots are voice-only");
                }
                // Voice gate (channel-permissions_20260923): joining voice is
                // publishing audio — check voice_min before taking the sid.
                if (media == SfuMedia.Audio)
                    RequireAllowed(post: false);
                // Mute gates ALL media (review fix): a combined video sid
                // carries mic audio and envelope-only forbids telling it
                // apart from pure camera — muted accounts publish nothing.
                RequireNotVoiceMuted();
                Room().Publish(this, pubSid, media, rung, kind);
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Published(Name, pubSid, media, rung, kind));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.RecordStart:
                // Recording is admin/owner-gated; the target sid may belong to
                // any member, but its publisher must hold an account for
                // attribution (anonymous legacy streams are refused). Grammar
                // follows CONFIG/KEYFRAME: `RECORD_START sid=<n>`.
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                var recStartSid = byte.Parse(RequireArg(control, "sid"));
                if (!Room().TryGetPublication(recStartSid, out var recPub) || recPub is null)
                    throw new ControlLineFormatException("sid is not published");
                var recPublisherUid = recPub.Publisher.User?.Id
                    ?? throw new ControlLineFormatException("publisher is anonymous");
                var recHeader = _recordings?.ConfigFor(RoomName!, recStartSid)
                    ?? throw new ControlLineFormatException("no stream header seen for sid (CONFIG missing)");
                RecordingRow startedRec;
                try
                {
                    startedRec = _recordings!.Start(RoomName!, recStartSid, recPublisherUid, recHeader);
                }
                catch (InvalidOperationException e)
                {
                    throw new ControlLineFormatException(e.Message);
                }
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Recording(startedRec.Id, recStartSid, "started"));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.RecordStop:
                RequireAuthenticated();
                RequireAdmin();
                var recStopSid = byte.Parse(RequireArg(control, "sid"));
                var stoppedRecording = _recordings?.Stop(RoomName!, recStopSid)
                    ?? throw new ControlLineFormatException("sid is not recording");
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Recording(stoppedRecording.Id, recStopSid, "stopped"));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Recordings:
                // Listing is member-visible: you can browse recordings of the
                // rooms you belong to (serving is member-checked separately).
                RequireAuthenticated();
                var listRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (!_identity.Users.IsMember(User!.Id, listRoom))
                    throw new ControlLineFormatException("not a member of this room");
                var rows = _recordings?.List(listRoom) ?? [];
                await SendLineAsync(SfuLines.RecordingsCount(rows.Count), ct);
                foreach (var row in rows)
                    await SendLineAsync(SfuLines.RecordingRow(row.Id,
                        Uri.EscapeDataString(row.Room), PublisherLabel(row.Publisher),
                        row.StartedMs, row.EndedMs ?? 0, row.SizeBytes, row.State,
                        row.SessionId), ct);
                break;

            case SfuVerbs.WatchStart:
                // Watch-together (watch-together_20260924): a room member
                // starts synchronized playback of one of THIS room's
                // recordings and becomes the locked presenter.
                RequireAuthenticated();
                var watchRecId = long.Parse(RequireArg(control, "rec"));
                var watchRow = _recordings?.Find(watchRecId)
                    ?? throw new ControlLineFormatException("no such recording");
                if (watchRow.Room != RoomName)
                    throw new ControlLineFormatException("no such recording");
                var presenterLabel = PublisherLabel(User!.Id);
                Rooms.WatchSession watchStarted;
                try
                {
                    watchStarted = _watches!.Start(RoomName!, watchRecId, ConnectionId, presenterLabel,
                        DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                }
                catch (InvalidOperationException e)
                {
                    throw new ControlLineFormatException(e.Message);
                }
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.WatchLine(watchStarted.RecId, watchStarted.PosMs, "paused",
                        watchStarted.ControllerLabel, watchStarted.UpdatedAtMs));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.WatchTs:
                // Presenter-only: announce position/state; the server at=
                // stamp lets followers correct drift off one clock.
                RequireAuthenticated();
                var watchPos = long.Parse(RequireArg(control, "pos"));
                var watchState = RequireArg(control, "state");
                if (watchState is not ("playing" or "paused"))
                    throw new ControlLineFormatException("state must be playing or paused");
                var watchUpdated = _watches?.Update(RoomName!, ConnectionId, watchPos, watchState == "playing",
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                    ?? throw new ControlLineFormatException("not the presenter");
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.WatchLine(watchUpdated.RecId, watchUpdated.PosMs, watchState,
                        watchUpdated.ControllerLabel, watchUpdated.UpdatedAtMs));
                break;

            case SfuVerbs.WatchStop:
                RequireAuthenticated();
                var watchEnded = _watches?.Stop(RoomName!, ConnectionId,
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                    ?? throw new ControlLineFormatException("not the presenter");
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.WatchStopLine(watchEnded.RecId));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.WatchTake:
                // Presenter-only handover: control moves to a named room
                // member (resolved through live membership).
                RequireAuthenticated();
                var targetName = Uri.UnescapeDataString(RequireArg(control, "to"));
                var target = Room().Members.FirstOrDefault(m => m.Name == targetName)
                    ?? throw new ControlLineFormatException("no such member");
                var targetLabel = Uri.EscapeDataString(target.Name) + "%23" +
                    (target.User?.Discriminator.ToString() ?? "0000");
                var watchTaken = _watches?.Take(RoomName!, ConnectionId, target.ConnectionId, targetLabel,
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                    ?? throw new ControlLineFormatException("not the presenter");
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.WatchTakenLine(watchTaken.ControllerLabel, watchTaken.UpdatedAtMs));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.SessionStart:
                // Room recording session (recording-mixing_20260924):
                // admin-gated like RECORD_START. Opens the session row, then
                // records every currently publishing attributed sid the
                // caps admit (recorded= is the honest count).
                RequireAuthenticated();
                RequireAdmin();
                var sessStartRoom = Room();
                if (_recordings!.ActiveSession(sessStartRoom.Name) is not null)
                    throw new ControlLineFormatException("session already recording");
                var startedSession = _recordings.StartSession(sessStartRoom.Name,
                    DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                var startedTracks = StartSessionTracks(sessStartRoom, startedSession.Id);
                // Direct replies precede every fire-and-forget relay
                // (channel-permissions ordering lesson): the acting admin's
                // first reads are deterministic.
                await SendLineAsync(SfuLines.SessionStarted(startedSession.Id,
                    Uri.EscapeDataString(sessStartRoom.Name), startedTracks.Count), ct);
                await SendLineAsync(SfuLines.Ok(), ct);
                foreach (var track in startedTracks)
                {
                    await RoomRelay.BroadcastAsync(_rooms, sessStartRoom.Name,
                        SfuLines.Recording(track.Id, (byte)track.Sid, "started"));
                }
                await RoomRelay.BroadcastAsync(_rooms, sessStartRoom.Name,
                    SfuLines.Session(startedSession.Id, Uri.EscapeDataString(sessStartRoom.Name), "started"));
                break;

            case SfuVerbs.SessionStop:
                RequireAuthenticated();
                RequireAdmin();
                var sessStopRoom = Room();
                var liveSession = _recordings!.ActiveSession(sessStopRoom.Name)
                    ?? throw new ControlLineFormatException("no active session");
                // Each finalized track relays RECORDING stopped first (the
                // RECORDING-pattern contract panels already hang on), then
                // the session's own closing lines.
                var finalizedTracks = _recordings.StopSessionTracks(sessStopRoom.Name, liveSession.Id);
                _recordings.StopSession(liveSession.Id, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                await SendLineAsync(SfuLines.SessionStopped(liveSession.Id,
                    Uri.EscapeDataString(sessStopRoom.Name)), ct);
                await SendLineAsync(SfuLines.Ok(), ct);
                foreach (var finalizedTrack in finalizedTracks)
                {
                    await RoomRelay.BroadcastAsync(_rooms, sessStopRoom.Name,
                        SfuLines.Recording(finalizedTrack.Id, (byte)finalizedTrack.Sid, "stopped"));
                }
                await RoomRelay.BroadcastAsync(_rooms, sessStopRoom.Name,
                    SfuLines.Session(liveSession.Id, Uri.EscapeDataString(sessStopRoom.Name), "stopped"));
                break;

            case SfuVerbs.Sessions:
                // Member-visible listing, RECORDINGS precedent.
                RequireAuthenticated();
                var sessListRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (!_identity.Users.IsMember(User!.Id, sessListRoom))
                    throw new ControlLineFormatException("not a member of this room");
                var sessionRows = _recordings?.ListSessions(sessListRoom) ?? [];
                var sessionCounts = _recordings?.RecordingCounts(sessListRoom) ?? new Dictionary<long, int>();
                await SendLineAsync(SfuLines.SessionsCount(sessionRows.Count), ct);
                foreach (var sessionRow in sessionRows)
                {
                    await SendLineAsync(SfuLines.SessionRow(sessionRow.Id,
                        Uri.EscapeDataString(sessionRow.Room), sessionRow.StartedMs,
                        sessionRow.EndedMs ?? 0,
                        sessionCounts.GetValueOrDefault(sessionRow.Id),
                        sessionRow.State), ct);
                }
                break;

            case SfuVerbs.Unpublish:
                RequireAuthenticated();
                var unpubSid = ParseSid(control);
                var unpub = Room().FindPublication(unpubSid);
                var unpubMedia = unpub?.Media ?? SfuMedia.Video;
                var unpubRung = unpub?.Rung;
                var unpubKind = unpub?.Kind;
                // Finalize first so the stopped relay precedes UNPUBLISHED.
                var stoppedRec = _recordings?.HandleUnpublish(RoomName!, unpubSid);
                if (stoppedRec is not null)
                    await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Recording(stoppedRec.Id, unpubSid, "stopped"));
                Room().Unpublish(this, unpubSid);
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Unpublished(Name, unpubSid, unpubMedia, unpubRung, unpubKind));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Subscribe:
                RequireAuthenticated();
                var sub = SfuSubscribe.Parse(control);
                // Listening to gated voice is gated too: audio-sid
                // subscriptions check voice_min — and voice mutes
                // (moderation-core_20260929).
                if (Room().TryGetPublication(sub.Sid, out var gatePub) && gatePub?.Media == SfuMedia.Audio)
                {
                    RequireAllowed(post: false);
                    RequireNotVoiceMuted();
                }
                Room().Subscribe(this, sub.Sid, sub.Rung);
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Unsubscribe:
                RequireAuthenticated();
                Room().Unsubscribe(this, ParseSid(control));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;

            case SfuVerbs.Keyframe:
                // Publisher announcement (handoff §2 job 4): recorded per sid
                // and relayed to that sid's subscribers for gated rendering.
                RequireAuthenticated();
                var kfSid = byte.Parse(RequireArg(control, "sid"));
                var frameId = uint.Parse(RequireArg(control, "frame_id"));
                if (Room().RecordKeyframe(this, kfSid, frameId))
                {
                    var kfRoom = Room();
                    if (kfRoom.TryGetPublication(kfSid, out var kfPub) && kfPub is not null)
                    {
                        foreach (var subscriber in kfPub.Subscribers.ToList())
                        {
                            if (subscriber is WebSocketSession ws)
                                _ = SafeSendLineAsync(ws, SfuLines.Keyframe(kfSid, frameId));
                        }
                    }
                }
                break;

            case SfuVerbs.KeyframeReq:
                RequireAuthenticated();
                var reqSid = byte.Parse(RequireArg(control, "sid"));
                var reqRoom = Room();
                if (reqRoom.TryGetPublication(reqSid, out var reqPub) && reqPub is not null)
                {
                    var now = DateTimeOffset.UtcNow;
                    if (now - _lastKeyframeReq >= TimeSpan.FromMilliseconds(1000))
                    {
                        _lastKeyframeReq = now;
                        if (reqPub.Publisher is WebSocketSession publisher)
                            await publisher.SendLineAsync(SfuLines.KeyframeReq(reqSid, Name), ct);
                    }
                    // Within the 1/s bucket: silently dropped (spec §2.2).
                }
                break;

            case SfuVerbs.Config:
                // Publisher announces its QOV file header for a rung
                // (QOV-S §2.1): relayed to that sid's subscribers so late
                // joiners can initialize their decoder.
                RequireAuthenticated();
                var cfgSid = byte.Parse(RequireArg(control, "sid"));
                var cfgData = RequireArg(control, "data");
                if (cfgData.Length > MaxConfigDataChars)
                    throw new ControlLineFormatException($"CONFIG data exceeds {MaxConfigDataChars} chars");
                var cfgRoom = Room();
                _recordings?.ObserveConfig(cfgRoom.Name, cfgSid, User?.Id ?? 0, cfgData);
                // Session auto-attach (recording-mixing_20260924): CONFIG is
                // the moment a sid becomes recordable (header cached), so a
                // live session picks up mid-session joiners right here.
                if (User is not null)
                    await TryAttachSessionAsync(cfgRoom, cfgSid, ct);
                if (cfgRoom.TryGetPublication(cfgSid, out var cfgPub) && cfgPub is not null
                    && cfgPub.Publisher == this)
                {
                    foreach (var subscriber in cfgPub.Subscribers.ToList())
                    {
                        if (subscriber is WebSocketSession ws)
                            _ = SafeSendLineAsync(ws, SfuLines.Config(cfgSid, cfgData));
                    }
                }
                break;

            case SfuVerbs.Report:
                RequireAuthenticated();
                var repSid = byte.Parse(RequireArg(control, "sid"));
                var loss = Math.Clamp(double.Parse(RequireArg(control, "loss"), System.Globalization.CultureInfo.InvariantCulture), 0, 100);
                var rtt = ulong.Parse(RequireArg(control, "rtt"));
                var buf = Math.Clamp(double.Parse(RequireArg(control, "buf"), System.Globalization.CultureInfo.InvariantCulture), 0, 10000);
                var repRoom = Room();
                if (repRoom.AddReport(this, repSid, new Rooms.ReportEntry(loss, rtt, buf, DateTimeOffset.UtcNow), out var merged)
                    && repRoom.TryGetPublication(repSid, out var repPub) && repPub is not null
                    && repPub.Publisher is WebSocketSession publisherSession)
                {
                    await publisherSession.SendLineAsync(SfuLines.Report(repSid, merged.Loss, merged.RttUs, merged.BufMs), ct);
                }
                break;

            case SfuVerbs.Search:
                // Per-room full-text search (message-search_20260923).
                // Gated like chat: an authenticated session searches the
                // room it joined — anonymous-but-authed guests included
                // (they can already chat there); other rooms ERR. Bots are
                // voice-only (bot-api_20260924) and never search.
                RequireAuthenticated();
                RequireNotBot();
                var searchRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var searchQuery = Uri.UnescapeDataString(RequireArg(control, "q"));
                var searchLimitRaw = control.Args.TryGetValue("limit", out var limitArg) ? limitArg : null;
                var searchLimit = searchLimitRaw is null ? 20 : int.Parse(searchLimitRaw);
                if (searchRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var hits = await _chat.SearchAsync(searchRoom, searchQuery, searchLimit);
                await SendLineAsync(SfuLines.Searched(hits.Count), ct);
                foreach (var hit in hits)
                    await SendLineAsync(SfuLines.SearchRow(hit.Id,
                        Uri.EscapeDataString(hit.Room), Uri.EscapeDataString(hit.From),
                        hit.TsMs, Uri.EscapeDataString(hit.Text)), ct);
                break;

            case SfuVerbs.Settings:
                // Channel settings read (channel-permissions_20260923):
                // member-visible; same-room only.
                RequireAuthenticated();
                var stRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (stRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var settings = _roomAccess?.Settings(stRoom)
                    ?? new Storage.RoomSettings(RoomAccess.Member, RoomAccess.Member);
                var you = (User is null || _roomAccess is null)
                    ? RoomAccess.Member
                    : _roomAccess.EffectiveRole(stRoom, User.Id);
                await SendLineAsync(SfuLines.SettingsReply(stRoom, settings.PostMin, settings.VoiceMin, you,
                    settings.SlowmodeSeconds), ct);
                break;

            case SfuVerbs.SettingsSet:
                RequireAuthenticated();
                var setRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var postMin = RequireArg(control, "post");
                var voiceMin = RequireArg(control, "voice");
                // slowmode_s is additive + optional (moderation-core_
                // 20260929): absent = keep the stored value.
                var setSlowmode = control.Args.TryGetValue("slowmode_s", out var rawSlowmode)
                    ? long.Parse(rawSlowmode)
                    : (long?)null;
                if (setRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                RequireRoomAdmin(setRoom);
                _roomAccess!.SetSettings(setRoom, postMin, voiceMin, setSlowmode);
                // OK precedes the broadcast deterministically (the relay is
                // fire-and-forget; OK-first gives the acting session a
                // stable first read). Per-recipient copies: each member's
                // line carries THEIR effective role, so clients decide from
                // `you` whether they may edit.
                var storedSlowmode = _roomAccess.Settings(setRoom).SlowmodeSeconds;
                await SendLineAsync(SfuLines.Ok(), ct);
                foreach (var member in Room().Members.ToList())
                {
                    if (member is not WebSocketSession ws) continue;
                    var memberYou = ws.User is null
                        ? RoomAccess.Member
                        : _roomAccess.EffectiveRole(setRoom, ws.User.Id);
                    _ = SafeSendLineAsync(ws, SfuLines.SettingsReply(setRoom, postMin, voiceMin, memberYou,
                        storedSlowmode));
                }
                break;

            case SfuVerbs.RoomRole:
                RequireAuthenticated();
                var roleRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var roleUser = long.Parse(RequireArg(control, "user"));
                var roleValue = RequireArg(control, "role");
                if (roleRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                RequireRoomAdmin(roleRoom);
                _roomAccess!.SetRoomRole(roleRoom, roleUser, roleValue);
                await SendLineAsync(SfuLines.Ok(), ct);
                await RoomRelay.BroadcastAsync(_rooms, roleRoom,
                    SfuLines.RoomRoleLine(roleRoom, roleUser, roleValue));
                break;

            case SfuVerbs.RoomRoles:
                RequireAuthenticated();
                var rolesRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (rolesRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var grants = _roomAccess?.RoomRoles(rolesRoom) ?? [];
                await SendLineAsync(SfuLines.RoomRolesCount(grants.Count), ct);
                foreach (var grant in grants)
                    await SendLineAsync(SfuLines.RoomRoleRow(grant.UserId,
                        Uri.EscapeDataString(grant.Name), grant.Role), ct);
                break;

            case SfuVerbs.Msg:
                RequireAuthenticated();
                RequireNotBot();
                RequireAllowed(post: true);
                RequireSlowmode();
                if (!control.Args.TryGetValue("text", out var text) || text.Length == 0)
                    throw new ControlLineFormatException("MSG requires text=<escaped>");
                var plain = Uri.UnescapeDataString(text);
                var tsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var messageId = await _chat.AppendAsync(RoomName!, Name, User?.Id, plain, tsMs);
                _lastMessageMs = tsMs;
                await ChatRelay.RelayAsync(_rooms, RoomName!, Name, User?.Id, plain, tsMs, messageId);
                // Cross-channel unread (chat-notifications_20261005):
                // content-free ACTIVITY pointers to other-room standing
                // members — the joined rooms already got the MSG itself.
                await ActivityRelay.FanoutAsync(_rooms, _identity, RoomName!, Name, User?.Id, plain);
                break;

            case SfuVerbs.MsgEdit:
            {
                // Message editing (message-editing_20261005): AUTHOR-ONLY —
                // the deliberate MSGDEL asymmetry (moderators may delete
                // others' messages; nobody edits them). Slowmode is NOT
                // consulted (an edit is not a post). Empty edits ERR —
                // removal is MSGDEL's job; the 4000-char plain cap keeps an
                // edit from growing a row past posting bounds (the wire's
                // 128 KB line buffer is the outer bound). Every refusal is
                // an ERR, never a session abort.
                RequireJoined();
                RequireNotBot();
                var editRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var editMsg = long.Parse(RequireArg(control, "msg"));
                var editRaw = RequireArg(control, "text");
                if (editRaw.Length == 0)
                    throw new ControlLineFormatException("MSGEDIT requires non-empty text=");
                if (editRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var editText = Uri.UnescapeDataString(editRaw);
                if (editText.Length > 4000)
                    throw new ControlLineFormatException("text too long (max 4000)");
                var storedEdit = _chat.FindMessage(editMsg)
                    ?? throw new ControlLineFormatException("no such message");
                if (storedEdit.Room != RoomName)
                    throw new ControlLineFormatException("no such message");
                if (storedEdit.Message.Deleted)
                    throw new ControlLineFormatException("message deleted");
                var editorUid = User?.Id ?? 0;
                if (editorUid == 0)
                    throw new ControlLineFormatException("claim an account to edit");
                var editedStamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if (!await _chat.EditAsync(editMsg, editorUid, editText, editedStamp))
                    throw new ControlLineFormatException("only the author can edit");
                await SendLineAsync(SfuLines.Ok(), ct);
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.MsgEdited(editMsg, editorUid, Name, editText, editedStamp));
                break;
            }

            case SfuVerbs.Typing:
            {
                // Composition signal (typing-indicators_20261005): the
                // chat-eligibility gate (joined, bots voice-only — they do
                // not announce), then the ≈1/2s bucket. Over-bucket replies
                // OK and relays NOTHING: the bucket bounds the spam surface
                // without erroring typers. Nothing is stored; the relay is
                // the whole feature.
                RequireJoined();
                RequireNotBot();
                var typingRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (typingRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var nowTyping = DateTimeOffset.UtcNow;
                await SendLineAsync(SfuLines.Ok(), ct);
                if (nowTyping - _lastTyping >= TimeSpan.FromMilliseconds(2000))
                {
                    _lastTyping = nowTyping;
                    await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                        SfuLines.TypingRelay(RoomName!, User?.Id, Name));
                }
                break;
            }

            case SfuVerbs.History:
            {
                // History pagination (history-pagination_20261005): chat
                // eligibility — joined, bots voice-only; an anonymous joined
                // member reads exactly like the backfill she already gets.
                // OK first, then the MSG burst in backfill shape/order, then
                // the HISTORY_DONE terminator.
                RequireJoined();
                RequireNotBot();
                var historyRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                if (historyRoom != RoomName)
                    throw new ControlLineFormatException("not in this room");
                var historyBefore = long.Parse(RequireArg(control, "before"));
                var historyLimit = control.Args.TryGetValue("limit", out var limitValue)
                                    && limitValue.Length > 0
                    ? int.Parse(limitValue)
                    : 50;
                var page = await _chat.PageBeforeAsync(historyRoom, historyBefore,
                    Math.Clamp(historyLimit, 1, 100));
                await SendLineAsync(SfuLines.Ok(), ct);
                foreach (var msg in page.Messages)
                    await SendLineAsync(SfuLines.Chat(msg.Sender, msg.TsMs, msg.Text,
                        msg.AttributedUser, msg.Id, msg.Deleted, msg.EditedMs), ct);
                await SendLineAsync(SfuLines.HistoryDone(historyRoom, page.Messages.Count, page.Remaining), ct);
                break;
            }

            case SfuVerbs.Roster:
            {
                // Server-wide roster (presence-status_20261005):
                // authenticated sessions only (CHANNELS precedent), bots
                // may list too (they ARE roster entries). The request
                // doubles as a live-transition subscription for this
                // session — clients that care send it once on connect.
                RequireAuthenticated();
                WantsRoster = true;
                if (_presence is null)
                    break;
                var snapshot = _presence.Snapshot();
                await SendLineAsync(SfuLines.RosterCount(snapshot.Count), ct);
                foreach (var account in snapshot)
                    await SendLineAsync(SfuLines.RosterRow(account.UserId,
                        Uri.EscapeDataString(account.Name),
                        account.Away ? "away" : "online", account.Bot), ct);
                break;
            }

            case SfuVerbs.RosterSet:
            {
                RequireAuthenticated();
                if (_presence is null)
                    break;
                var wanted = Uri.UnescapeDataString(RequireArg(control, "state"));
                if (wanted is not ("away" or "online"))
                    throw new ControlLineFormatException("state must be away or online");
                if (User is null || User.Id == 0)
                    break; // unattributed: nothing to set
                await _presence.SetStateAsync(User.Id, wanted == "away", this);
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.MsgDel:
            {
                // Moderation-core_20260929: author or moderator; params
                // first. Tombstone + room relay; double-delete is an ERR.
                var delId = long.Parse(RequireArg(control, "msg"));
                RequireAuthenticated();
                var stored = _chat.FindMessage(delId)
                    ?? throw new ControlLineFormatException("no such message");
                if (stored.Room != RoomName)
                    throw new ControlLineFormatException("no such message");
                var row = stored.Message;
                var effective = User is null
                    ? RoomAccess.Member
                    : _roomAccess!.EffectiveRole(RoomName!, User.Id);
                var isModerator = User is not null && ModerationGate.CanModerate(CurrentRole(), effective);
                var isAuthor = User is { } sender && sender.Id != 0 && row.SenderUid == sender.Id;
                if (!isAuthor && !isModerator)
                    throw new ControlLineFormatException("author or moderator required");
                if (row.Deleted)
                    throw new ControlLineFormatException("already deleted");
                await _chat.TombstoneAsync(delId);
                await SendLineAsync(SfuLines.Ok(), ct);
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.MsgDelLine(delId));
                break;
            }

            case SfuVerbs.React:
            case SfuVerbs.Unreact:
            {
                // Reactions (reactions_20260929): claimed accounts only —
                // reactions are attributed, like bans — in the joined room,
                // palette-bound, never on tombstones. OK first, then the
                // room relay carrying the post-apply aggregate (the tombstone
                // precedent); a no-op react/unreact answers OK silently.
                RequireAuthenticated();
                RequireNotBot();
                var reactRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                var reactMsg = long.Parse(RequireArg(control, "msg"));
                var emoji = Uri.UnescapeDataString(RequireArg(control, "emoji"));
                if (reactRoom != RoomName)
                    throw new ControlLineFormatException("no such message in this room");
                var actor = User ?? throw new ControlLineFormatException("reactions require a claimed account");
                var reactTarget = _chat.FindMessage(reactMsg)
                    ?? throw new ControlLineFormatException("no such message");
                if (reactTarget.Room != RoomName || reactTarget.Message.Deleted)
                    throw new ControlLineFormatException("no such message");
                if (control.Verb == SfuVerbs.React)
                {
                    if (!ReactionPalette.Contains(emoji))
                        throw new ControlLineFormatException("unsupported emoji");
                    var applied = _reactions!.React(reactMsg, actor.Id, emoji,
                        DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                    await SendLineAsync(SfuLines.Ok(), ct);
                    if (applied.Added)
                        await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                            SfuLines.Reacted(reactMsg, actor.Id, actor.Name, emoji, applied.Count));
                }
                else
                {
                    var removed = _reactions!.Unreact(reactMsg, actor.Id, emoji);
                    await SendLineAsync(SfuLines.Ok(), ct);
                    if (removed.Removed)
                        await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                            SfuLines.Unreacted(reactMsg, actor.Id, actor.Name, emoji, removed.Count));
                }
                break;
            }

            case SfuVerbs.Token:
                RequireAuthenticated();
                var targetRoom = control.Args.TryGetValue("room", out var r) && r.Length > 0
                    ? Uri.UnescapeDataString(r)
                    : throw new ControlLineFormatException("TOKEN requires room=<escaped>");
                await SendLineAsync(SfuLines.TokenReply(_tokens.Mint(targetRoom)), ct);
                break;


            case SfuVerbs.Presence:
                RequireAuthenticated();
                var muted = ParseFlag(control, "muted");
                var deafened = ParseFlag(control, "deafened");
                var presence = Room().SetPresence(this, muted, deafened);
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Presence(Name, presence.Muted, presence.Deafened));
                break;

            case SfuVerbs.Speaking:
                RequireAuthenticated();
                var state = control.Args.TryGetValue("state", out var st) ? st : "";
                if (state != "on" && state != "off")
                    throw new ControlLineFormatException("SPEAKING requires state=on|off");
                await RoomRelay.BroadcastAsync(_rooms, RoomName!, SfuLines.Speaking(Name, state == "on"));
                break;

            case SfuVerbs.Pong:
                break;

            case SfuVerbs.Leave:
            {
                // In-place room switch (channel-lifecycle_20260929): leave
                // the room, keep the socket and the standing membership —
                // the connection may JOIN another channel right after.
                RequireJoined();
                await SendLineAsync(SfuLines.Ok(), ct);
                await LeaveCurrentRoomAsync(ct);
                break;
            }

            case SfuVerbs.Channels:
            {
                // The navigation surface (channel-lifecycle_20260929).
                // Unauthenticated connections get the DISCOVERABLE browse
                // list (moderation-completion_20260930): active discoverable
                // channels only. Authenticated members see active channels;
                // admins also see archived rows flagged.
                var isAdmin = Authenticated && User is not null && UserRoles.IsAdmin(CurrentRole());
                var list = _channels!.List()
                    .Where(c => !c.IsArchived || isAdmin)
                    .Where(c => Authenticated || c.IsDiscoverable)
                    .ToList();
                await SendLineAsync(SfuLines.ChannelsReply(list.Count), ct);
                foreach (var row in list)
                    await SendLineAsync(SfuLines.ChannelRow(row.Name, row.Kind, row.Topic,
                        row.Position, row.CategoryName, row.CategoryPosition,
                        row.IsAnonymousAllowed, row.IsDiscoverable, row.IsArchived), ct);
                break;
            }

            case SfuVerbs.ChannelCreate:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                var chanKind = RequireArg(control, "kind");
                var topic = control.Args.TryGetValue("topic", out var createTopic) ? Uri.UnescapeDataString(createTopic) : null;
                var category = control.Args.TryGetValue("category", out var createCategory) ? Uri.UnescapeDataString(createCategory) : null;
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                _channels!.Create(name, chanKind, topic, ResolveCategoryId(category),
                    ClusterEvent("channel.create", name));
                await SendLineAsync(SfuLines.Ok(), ct);
                await BroadcastChannelAsync(name, ct);
                break;
            }

            case SfuVerbs.ChannelUpdate:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                var newName = control.Args.TryGetValue("new_name", out var updNewName) ? Uri.UnescapeDataString(updNewName) : null;
                var topic = control.Args.TryGetValue("topic", out var updTopic) ? Uri.UnescapeDataString(updTopic) : null;
                var updChanKind = control.Args.TryGetValue("kind", out var updKind) ? Uri.UnescapeDataString(updKind) : null;
                long? pos = control.Args.TryGetValue("pos", out var updPos) ? long.Parse(updPos) : null;
                bool setCategory = control.Args.TryGetValue("category", out var updCategory);
                long? categoryId = setCategory ? ResolveCategoryId(Uri.UnescapeDataString(updCategory)) : null;
                bool? anonymous = control.Args.TryGetValue("anonymous", out var updAnon) ? updAnon != "0" : null;
                bool? discoverable = control.Args.TryGetValue("discoverable", out var updDisc) ? updDisc != "0" : null;
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                // Rename first (the row moves), then attributes under the
                // new name. The cascade carries messages/members/recordings.
                // Each mutation carries its own outbox event (rename's
                // replay needs the old→new pair to move the live room).
                if (newName is not null && newName != name)
                    _channels!.Rename(name, newName, ClusterEvent("channel.update", name, newName));
                _channels!.Update(newName ?? name, topic, updChanKind, pos, setCategory ? categoryId : null,
                    anonymous, discoverable, ClusterEvent("channel.update", newName ?? name));
                await SendLineAsync(SfuLines.Ok(), ct);
                await BroadcastChannelAsync(newName ?? name, ct);
                break;
            }

            case SfuVerbs.ChannelArchive:
            case SfuVerbs.ChannelUnarchive:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                var archiving = control.Verb == SfuVerbs.ChannelArchive;
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                if (!_channels!.Exists(name))
                {
                    await SendLineAsync(SfuLines.Error("no such channel"), ct);
                    break;
                }
                _channels.SetArchived(name, archiving,
                    ClusterEvent(archiving ? "channel.archive" : "channel.unarchive", name));
                await SendLineAsync(SfuLines.Ok(), ct);
                // The broadcast precedes the kicks: kicked members are out
                // of the registry (AllMembers) and would never see the row
                // otherwise. They learn archived=1, then leave in place.
                await BroadcastChannelAsync(name, ct);
                if (archiving)
                {
                    // KICK-teardown precedent, minus the socket close: live
                    // members leave the room in place and can JOIN elsewhere
                    // (their standing membership is untouched). The archive
                    // replay shares this exact move (RegistrySync).
                    await RegistrySync.KickRoomAsync(_rooms, name, ct, except: this);
                }
                break;
            }

            case SfuVerbs.CategoryCreate:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                _channels!.CreateCategory(name, ClusterEvent("category.create", name));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.CategoryUpdate:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                var newName = control.Args.TryGetValue("new_name", out var catNewName) ? Uri.UnescapeDataString(catNewName) : null;
                long? pos = control.Args.TryGetValue("pos", out var catPos) ? long.Parse(catPos) : null;
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                var category = FindCategory(name) ?? throw new ControlLineFormatException("no such category");
                _channels!.UpdateCategory(category, newName, pos, ClusterEvent("category.update", name));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.CategoryDelete:
            {
                var name = Uri.UnescapeDataString(RequireArg(control, "name"));
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                var category = FindCategory(name) ?? throw new ControlLineFormatException("no such category");
                _channels!.DeleteCategory(category, ClusterEvent("category.delete", name));
                await SendLineAsync(SfuLines.Ok(), ct);
                break;
            }

            case SfuVerbs.Purge:
            {
                var purgeRoom = Uri.UnescapeDataString(RequireArg(control, "room"));
                long? user = control.Args.TryGetValue("user", out var purgeUser)
                    ? (long.TryParse(purgeUser, out var pu) ? pu : throw new ControlLineFormatException("valid user required"))
                    : null;
                var last = control.Args.TryGetValue("last", out var purgeLast) ? int.Parse(purgeLast) : 50;
                RequireJoined();
                RequireAuthenticated();
                RequireModerationAdmin(purgeRoom);
                // Hard delete (spec): the store's triggers clean FTS + reactions;
                // live clients keep rendering until reload (documented).
                var count = await _chat.PurgeAsync(purgeRoom, user, last);
                var actor = ModeratorLabel();
                await SendLineAsync(SfuLines.Purged(purgeRoom, count, actor), ct);
                await RoomRelay.BroadcastAsync(_rooms, purgeRoom, SfuLines.Purged(purgeRoom, count, actor));
                break;
            }

            case SfuVerbs.Audit:
            {
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                long? actor = control.Args.TryGetValue("actor", out var auditActor) ? long.Parse(auditActor) : null;
                var auditRoom = control.Args.TryGetValue("room", out var auditRoomArg) ? Uri.UnescapeDataString(auditRoomArg) : null;
                var action = control.Args.TryGetValue("action", out var auditAction) ? Uri.UnescapeDataString(auditAction) : null;
                var limit = control.Args.TryGetValue("limit", out var auditLimit) ? int.Parse(auditLimit) : 100;
                var auditRows = _audit!.List(actor, auditRoom, action, limit);
                await SendLineAsync(SfuLines.AuditReply(auditRows.Count), ct);
                foreach (var row in auditRows)
                    await SendLineAsync(SfuLines.AuditRow(row.Id, row.ActorName, row.Action,
                        row.Room, row.Target, row.Detail, row.IsOk, row.CreatedMs), ct);
                break;
            }

            case SfuVerbs.AccountDisable:
            case SfuVerbs.AccountEnable:
            {
                var targetArg = RequireArg(control, "user");
                if (!long.TryParse(targetArg, out var targetId))
                    throw new ControlLineFormatException("valid user required");
                var reason = control.Args.TryGetValue("reason", out var disableReason)
                    ? Uri.UnescapeDataString(disableReason)
                    : null;
                var disabling = control.Verb == SfuVerbs.AccountDisable;
                RequireAuthenticated();
                RequireNotBot();
                RequireAdmin();
                var targetAccount = _identity.Users.Find(targetId)
                    ?? throw new ControlLineFormatException("no such user");
                // Strictly-above-target (ROLE_SET/KICK precedent): rank beats
                // rank; the bootstrap owner is untouchable; never self.
                RequireActorAboveTargetRole(targetAccount.Role, disabling ? "disable" : "enable");

                _identity.Users.SetDisabled(targetId, disabling);
                _identity.Sessions.RevokeAllFor(targetId);
                await SendLineAsync(SfuLines.Account(targetId, disabling), ct);
                if (disabling)
                {
                    // Live revocation: every joined socket of the account —
                    // media torn down first (UNPUBLISHED relays), then the
                    // bounded-graceful kick (KICK precedent). ENABLE touches
                    // stored state only; revoked sessions stay revoked.
                    foreach (var victim in _rooms.AllMembers()
                                 .OfType<WebSocketSession>()
                                 .Where(m => m.User?.Id == targetId)
                                 .ToList())
                    {
                        await victim.UnpublishAllMediaAsync();
                        await victim.CloseByModerationAsync();
                    }
                }
                break;
            }

            case SfuVerbs.Bye:
                await SendLineAsync(SfuLines.Ok(), ct);
                _rooms.Leave(this);
                await _socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "BYE", ct);
                break;

            default:
                await SendLineAsync(SfuLines.Error($"unknown verb '{control.Verb}'"), ct);
                break;
        }
    }

    /// <summary>Multi-token AUTH (users-invites_20260922): a `ses_` session
    /// token authenticates identity and requires standing room membership; an
    /// invite (or legacy room token) grants membership, attributed to the
    /// claimed account when one is present. Anonymous legacy tokens keep the
    /// bare M0 behavior. Returns true when the backfill + history replay
    /// should follow.</summary>
    private async ValueTask<bool> HandleAuthAsync(ControlLine control, CancellationToken ct)
    {
        var token = SfuAuth.Parse(control);

        if (token.StartsWith("ses_", StringComparison.Ordinal))
        {
            var userId = _identity.Sessions.Resolve(token);
            var user = userId is null ? null : _identity.Users.Find(userId.Value);
            if (user is null)
            {
                await SendLineAsync(SfuLines.Error("invalid token"), ct);
                return false;
            }

            // Remember the identity even when membership is missing: the
            // client's follow-up invite AUTH must attach the account, not
            // silently degrade to anonymous.
            var previousUser = User;
            var previousName = Name;
            User = user;
            Name = user.Name;
            AnnounceIdentityCorrection(user, previousUser, previousName);

            // Disable seam (moderation-completion_20260930): AFTER the
            // identity attaches (the ban-seam shape) — the refused account
            // stays attached, so the follow-up invite AUTH hits the
            // invite-path disable seam and the invite is not burned.
            if (_identity.Users.IsDisabled(user.Id))
            {
                await SendLineAsync(SfuLines.Error("account disabled"), ct);
                return false;
            }

            // Ban seam (moderation-core_20260929): a banned account is
            // refused with a distinct reason, membership notwithstanding.
            if (IsBanned(RoomName!, user.Id))
            {
                await SendLineAsync(SfuLines.Error("banned from this room"), ct);
                return false;
            }

            if (!_identity.Users.IsMember(user.Id, RoomName!))
            {
                await SendLineAsync(SfuLines.Error("not a member of this room"), ct);
                return false;
            }

            Authenticated = true;
            await SendLineAsync(SfuLines.Ok(), ct);
            await SendLineAsync(SfuLines.Ident(user.Id, user.Name, user.Discriminator, user.Role), ct);
            return true;
        }

        // Bot path (bot-api_20260924): the token IS the bot's credential for
        // its one minted room. Resolves the account (role bot), keeps the
        // identity on a membership miss so the ERR explains the room, never
        // silently anonymizes.
        if (token.StartsWith("bot_", StringComparison.Ordinal))
        {
            var bot = _identity.Bots.Resolve(token);
            if (bot is null)
            {
                await SendLineAsync(SfuLines.Error("invalid token"), ct);
                return false;
            }
            var botPreviousUser = User;
            var botPreviousName = Name;
            User = bot;
            Name = bot.Name;
            AnnounceIdentityCorrection(bot, botPreviousUser, botPreviousName);

            if (_identity.Users.IsDisabled(bot.Id))
            {
                await SendLineAsync(SfuLines.Error("account disabled"), ct);
                return false;
            }

            if (IsBanned(RoomName!, bot.Id))
            {
                await SendLineAsync(SfuLines.Error("banned from this room"), ct);
                return false;
            }

            if (!_identity.Users.IsMember(bot.Id, RoomName!))
            {
                await SendLineAsync(SfuLines.Error("not a member of this room"), ct);
                return false;
            }
            Authenticated = true;
            await SendLineAsync(SfuLines.Ok(), ct);
            await SendLineAsync(SfuLines.Ident(bot.Id, bot.Name, bot.Discriminator, bot.Role), ct);
            return true;
        }

        // Invite path: burn one use; the legacy ITokenStore is the back-compat
        // shim for pre-identity token sources (tests, external minters).
        // Ban seam BEFORE consuming (moderation-core_20260929): a session
        // carrying an attached identity (session AUTH refused → invite
        // retry) must not buy its way past a ban — the mint-then-claim
        // catch. Anonymous sessions can't be banned (account-scoped).
        if (User is { } candidate && IsBanned(RoomName!, candidate.Id))
        {
            await SendLineAsync(SfuLines.Error("banned from this room"), ct);
            return false;
        }
        // Disable seam BEFORE consuming (the ban-seam shape): the invite
        // must survive a refused AUTH (disabled account), unusable by the
        // disabled account but intact for everyone else.
        if (User is { } disabledCandidate && _identity.Users.IsDisabled(disabledCandidate.Id))
        {
            await SendLineAsync(SfuLines.Error("account disabled"), ct);
            return false;
        }
        var granted = _identity.Invites.TryConsume(token, RoomName!, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds())
                      || _tokens.Validate(token, RoomName!);
        Authenticated = granted;
        if (!granted)
        {
            await SendLineAsync(SfuLines.Error("invalid token"), ct);
            return false;
        }

        if (User is not null)
            _identity.Users.AddMembership(User.Id, RoomName!);
        await SendLineAsync(SfuLines.Ok(), ct);
        if (User is not null)
            await SendLineAsync(SfuLines.Ident(User.Id, User.Name, User.Discriminator, User.Role), ct);
        return true;
    }

    /// <summary>Identity correction (oidc-signup_20260922, shared with the bot
    /// AUTH path since bot-api_20260924): nameless/placeholder joins leave a
    /// phantom entry in other members' lists that the real LEFT would never
    /// match. Re-announce: the placeholder leaves, the account joins —
    /// additive reuse of JOINED/LEFT, grammar unchanged, bot=1 riding for
    /// bot accounts so clients can tag them.
    ///
    /// The guard keys on the ATTACHED IDENTITY (announce when none was set
    /// or the account changed), never on the display name: the common
    /// claimed flow joins under its own name and the join broadcast is
    /// anonymous by construction (AUTH always follows JOIN on a fresh
    /// socket), so a name-equality guard starves every roster of the id —
    /// the room-roles and moderation UIs key their targets by it.
    /// Re-announces are idempotent client-side (members upsert by user id).
    /// </summary>
    private void AnnounceIdentityCorrection(QordUser user, QordUser? previousUser, string previousName)
    {
        if (previousUser is not null && previousUser.Id == user.Id)
            return;
        if (RoomName is null || !_rooms.TryGetRoom(RoomName, out var room) || room is null)
            return;
        var leftLine = SfuLines.Left(previousName);
        var joinedLine = SfuLines.Joined(user.Name, user.Id, user.Discriminator,
            bot: user.Role == UserRoles.Bot);
        foreach (var member in room.Members.ToList())
        {
            if (member is not WebSocketSession other || ReferenceEquals(other, this))
                continue;
            _ = SendSafeAsync(other, leftLine);
            _ = SendSafeAsync(other, joinedLine);
        }
    }

    /// <summary>CLAIM invite= name= room= [discrim=] → account + session.
    /// The bootstrap token claims as the owner instead of consuming an
    /// invite. Discriminator rerolls happen before the claim: a taken one is
    /// an ERR and does not burn the invite.</summary>
    private async ValueTask HandleClaimAsync(ControlLine control, CancellationToken ct)
    {
        var claim = SfuClaim.Parse(control);
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        QordUser user;
        if (claim.Invite.StartsWith("boot_", StringComparison.Ordinal))
        {
            if (!_identity.Bootstrap.TryRedeem(claim.Invite))
                throw new ControlLineFormatException("invalid invite");
            user = _identity.Users.Create(claim.Name, UserRoles.Owner,
                preferredDiscriminator: claim.Discriminator);
            _identity.Users.AddMembership(user.Id, claim.Room);
        }
        else
        {
            if (claim.Discriminator is not null
                && _identity.Users.FindByName(claim.Name, claim.Discriminator) is not null)
                throw new ControlLineFormatException("discriminator taken");
            if (!_identity.Invites.TryConsume(claim.Invite, claim.Room, nowMs)
                && !_tokens.Validate(claim.Invite, claim.Room))
                throw new ControlLineFormatException("invalid invite");
            user = _identity.Users.Create(claim.Name, UserRoles.Member,
                preferredDiscriminator: claim.Discriminator);
            _identity.Users.AddMembership(user.Id, claim.Room);
        }

        // Ban seam post-mint (moderation-core_20260929): a fresh account
        // can't be banned, but the boot path and any future account-
        // resolving claim must not mint membership past a ban row.
        if (IsBanned(claim.Room, user.Id))
        {
            await SendLineAsync(SfuLines.Error("banned from this room"), ct);
            return;
        }

        var session = _identity.Sessions.Issue(user.Id);
        User = user;
        Name = user.Name;
        await SendLineAsync(SfuLines.Claimed(user.Id, user.Name, user.Discriminator, user.Role, session), ct);
    }

    /// <summary>Starts a session recorder for every live publication in the
    /// room (SESSION_START's snapshot pass) and returns the started rows so
    /// the caller relays them after the direct replies. Skips anonymously-
    /// published sids, sids without an observed CONFIG header, and whatever
    /// the caps refuse — recorded= stays honest about what actually
    /// records.</summary>
    private List<Recordings.RecordingRow> StartSessionTracks(Rooms.Room room, long sessionId)
    {
        var started = new List<Recordings.RecordingRow>();
        foreach (var pub in room.PublicationSnapshot())
        {
            var row = TryStartSessionRecording(room.Name, pub.Sid, sessionId);
            if (row is not null)
                started.Add(row);
        }
        return started;
    }

    /// <summary>Attempts one session recording for a sid; returns the new
    /// row or null when the sid is unattributed, headerless, already
    /// recording, or over the cap — a session tracks what it can, never a
    /// hard failure. Relaying is the caller's job (ordering).</summary>
    private Recordings.RecordingRow? TryStartSessionRecording(string roomName, byte sid, long sessionId)
    {
        if (_recordings is null)
            return null;
        if (!Room().TryGetPublication(sid, out var pub) || pub is null)
            return null;
        // Ladder publishers (wasm-encoder_20261008) keep ONE camera track in
        // a session — the highest rung only; lower rungs are the same person.
        if (!Room().IsTopCameraRung(sid))
            return null;
        var publisherUid = pub.Publisher.User?.Id;
        if (publisherUid is null)
            return null; // anonymous publishers are refused (attribution)
        var header = _recordings.ConfigFor(roomName, sid);
        if (header is null)
            return null;
        try
        {
            return _recordings.Start(roomName, sid, publisherUid.Value, header, sessionId);
        }
        catch (InvalidOperationException)
        {
            return null; // cap reached or already recording
        }
    }

    /// <summary>CONFIG-time session attach: a live session picks up a
    /// mid-session joiner the moment its header becomes recordable. This
    /// relay fires immediately — it IS the RECORDING-pattern event for the
    /// sid, not part of a reply sequence.</summary>
    private async Task TryAttachSessionAsync(Rooms.Room room, byte sid, CancellationToken ct)
    {
        if (_recordings is null)
            return;
        var activeSession = _recordings.ActiveSession(room.Name);
        if (activeSession is null)
            return;
        var row = TryStartSessionRecording(room.Name, sid, activeSession.Id);
        if (row is not null)
        {
            await RoomRelay.BroadcastAsync(_rooms, room.Name,
                SfuLines.Recording(row.Id, sid, "started"));
        }
    }

    private void RequireAdmin()
    {
        if (User is null || !UserRoles.IsAdmin(CurrentRole()))
            throw new ControlLineFormatException("admin required");
    }

    /// <summary>The account's CURRENT role, read from the store — ROLE_SET
    /// must take effect on live sessions without a reconnect
    /// (moderation-core_20260929); the session's User snapshot predates it.</summary>
    private string CurrentRole() =>
        User is null ? UserRoles.Member : _identity.Users.Find(User.Id)?.Role ?? UserRoles.Member;

    /// <summary>Moderation gate (moderation-core_20260929): account role
    /// folds up (owner/admin/moderator) or the per-room room_roles admin;
    /// per-room 'moderator' and bots never pass (ModerationGate). Anonymous
    /// sessions carry no account and are refused here.</summary>
    private void RequireModerationAdmin(string room)
    {
        if (User is null)
            throw new ControlLineFormatException("moderation admin required");
        var effective = _roomAccess is null
            ? RoomAccess.Member
            : _roomAccess.EffectiveRole(room, User.Id);
        if (!ModerationGate.CanModerate(CurrentRole(), effective))
            throw new ControlLineFormatException("moderation admin required");
    }

    /// <summary>Live WebSocket sessions in a room belonging to one account
    /// (moderation-core_20260929).</summary>
    private List<WebSocketSession> LiveAccountSessions(string room, long userId) =>
        _rooms.MembersSnapshot(room)
            .OfType<WebSocketSession>()
            .Where(session => session.User?.Id == userId)
            .ToList();

    /// <summary>Kick target resolution: a numeric user= is an account id
    /// (its live sessions in the room must exist — membership removal
    /// happens at the call site); otherwise a room-member NAME, so
    /// anonymous members are kickable (claimed members matched by name lose
    /// membership too, at the call site).</summary>
    private List<WebSocketSession> ResolveModerationTargets(string room, string userArg)
    {
        if (long.TryParse(userArg, out var userId))
        {
            if (_identity.Users.Find(userId) is null)
                throw new ControlLineFormatException("no such user");
            var accountVictims = LiveAccountSessions(room, userId);
            if (accountVictims.Count == 0)
                throw new ControlLineFormatException("target is not in this room");
            return accountVictims;
        }
        var byName = _rooms.MembersSnapshot(room)
            .OfType<WebSocketSession>()
            .Where(session => session.Name == userArg)
            .ToList();
        if (byName.Count == 0)
            throw new ControlLineFormatException("no such member");
        return byName;
    }

    /// <summary>Ban check at the entry seams (AUTH ses/bot, invite AUTH
    /// with an attached identity, CLAIM post-mint): an active ban refuses
    /// with a DISTINCT reason the client can render as "banned".</summary>
    private bool IsBanned(string room, long userId) =>
        _identity.Mods.ActiveLookup(room, userId, ModActionKind.Ban,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) is not null;

    /// <summary>Per-session inter-message clock (moderation-core_20260929
    /// slowmode): the room's slowmode_s gate; 0/off leaves MSG untouched.
    /// ERR, never an abort.</summary>
    private long _lastMessageMs;

    private void RequireSlowmode()
    {
        var slowmode = _roomAccess?.Settings(RoomName!).SlowmodeSeconds ?? 0;
        if (slowmode <= 0) return;
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (_lastMessageMs != 0 && nowMs - _lastMessageMs < slowmode * 1000L)
            throw new ControlLineFormatException($"slowmode: wait {slowmode}s between messages");
    }

    /// <summary>Moderation hierarchy (review fix): the bootstrap owner is
    /// never a target; admins are moderated only by the owner. Remedial
    /// verbs (UNBAN/UNMUTE) stay ungated by hierarchy.</summary>
    private void RequireActorAboveTarget(WebSocketSession victim)
    {
        if (victim.User is { } target)
            RequireActorAboveTargetRole(target.Role, "kick");
    }

    private void RequireActorAboveTargetRole(string targetRole, string verb)
    {
        if (targetRole == UserRoles.Owner
            || (targetRole == UserRoles.Admin && CurrentRole() != UserRoles.Owner))
            throw new ControlLineFormatException($"cannot {verb} an owner/admin account");
    }

    /// <summary>Voice-mute enforcement (moderation-core_20260929): the same
    /// seam as the voice_min gate — audio PUBLISH and audio-sid SUBSCRIBE.
    /// Account-scoped, lazy expiry; anonymous sessions can't be muted.</summary>
    private void RequireNotVoiceMuted()
    {
        if (User is null || _identity.Mods is null) return;
        if (_identity.Mods.ActiveLookup(RoomName!, User.Id, ModActionKind.VoiceMute,
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) is not null)
            throw new ControlLineFormatException("you are muted in this room");
    }

    /// <summary>The name#discrim label moderation relays carry.</summary>
    private string ModeratorLabel()
        => User is null ? "server" : $"{User.Name}#{User.Discriminator}";

    /// <summary>In-place room teardown shared by LEAVE, archive kicks and
    /// the disconnect finally (channel-lifecycle_20260929): finalize this
    /// session's recordings (relaying the stopped broadcasts BEFORE leaving
    /// so panels learn the recording ended), end a held watch presenter
    /// lock, then leave — the registry's LEFT broadcast rides RoomBroadcaster.
    /// Standing membership is untouched; the socket stays usable.</summary>
    public async Task LeaveCurrentRoomAsync(CancellationToken ct)
    {
        if (RoomName is null)
            return;
        var stopped = _recordings?.HandleDisconnect(RoomName, User?.Id) ?? [];
        foreach (var row in stopped)
            await RoomRelay.BroadcastAsync(_rooms, row.Room,
                SfuLines.Recording(row.Id, (byte)row.Sid, "stopped"));
        var endedWatch = _watches?.ForceStopIfController(RoomName, ConnectionId,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        if (endedWatch is not null)
            await RoomRelay.BroadcastAsync(_rooms, RoomName,
                SfuLines.WatchStopLine(endedWatch.RecId));
        var releasedRoom = RoomName; // the registry nulls RoomName on Leave
        _rooms.Leave(this);
        Joined = false;
        RoomName = null;
        // Cluster release (clustering_20260930): a room with no live
        // members anywhere on this node frees its claim immediately. A
        // no-op unless we own it (the store checks node_id).
        if (_cluster is not null && releasedRoom is not null)
            _cluster.ReleaseIfEmpty(releasedRoom);
        try
        {
            await SendLineAsync(SfuLines.Left(Name, User?.Id, User?.Discriminator), ct);
        }
        catch (WebSocketException)
        {
            // Dead socket — the run loop's own cleanup path owns it.
        }
    }

    /// <summary>Resolves a wire category NAME to its id: an ABSENT arg is
    /// null (create uncategorized / update keeps), an EMPTY value is 0
    /// (update clears to uncategorized), unknown names are ERRs
    /// (params-first convention).</summary>
    private long? ResolveCategoryId(string? categoryName)
    {
        if (categoryName is null)
            return null;
        if (categoryName.Length == 0)
            return 0;
        return FindCategory(categoryName)
            ?? throw new ControlLineFormatException("no such category");
    }

    private long? FindCategory(string categoryName)
        => _channels!.ListCategories().FirstOrDefault(c => c.Name == categoryName)?.Id;

    /// <summary>The registry-outbox descriptor for a channel/category
    /// mutation (clustering_20260930): null when single-node — the store
    /// skips the outbox insert and no poller exists. In cluster mode the
    /// event lands in the mutation's transaction and every other node
    /// replays it within ~1s.</summary>
    private string? ClusterEvent(string op, string name, string? to = null)
        => _cluster is null ? null : RegistrySync.EncodeEvent(op, name, to, _cluster.NodeId);

    /// <summary>The full-row CHANNEL broadcast to every joined session on
    /// the server (channel mutations concern the whole registry, not one
    /// room); stateless clients converge on the row. The replay pipeline
    /// (RegistrySync) reuses the exact same emitter, so live and replayed
    /// mutations cannot drift.</summary>
    private Task BroadcastChannelAsync(string name, CancellationToken ct)
        => RegistrySync.BroadcastChannelRowAsync(_rooms, _channels!, name, ct);

    /// <summary>Server-side socket teardown (KICK/BAN). The KICKED relay is
    /// sent BEFORE this so the target sees why it died — and this close is
    /// BOUNDED-graceful for exactly that reason: an instant abort's RST
    /// discards the peer's unread kernel buffer, so under load the victim
    /// could lose the KICKED line entirely (observed as suite-load flake).
    /// CloseAsync lets the peer's receive pump drain the buffered line, but
    /// it is wrapped in a hard 250 ms bound with the abort as fallback: a
    /// peer with no outstanding receive never acks a close (the original
    /// CloseAsync stall that killed the moderator's dispatch), and a dead
    /// peer must not hold the moderator hostage. The run loop's finally
    /// owns the rest (leave, recordings, watch).</summary>
    public async Task CloseByModerationAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(250));
            await _socket.CloseAsync(WebSocketCloseStatus.PolicyViolation, "kicked", cts.Token);
            return;
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException)
        {
            // No ack in time (or transport already dead) — abort, as before.
        }
        _socket.Abort();
    }

    /// <summary>Server-side media teardown (MUTE): mirrors the UNPUBLISH
    /// verb for EVERY sid this session publishes — audio, video, and the
    /// combined camera sid whose audio is invisible to the envelope —
    /// recordings finalize first, then the room-wide UNPUBLISHED relay.
    /// Permission-level teardown; envelope-only is untouched.</summary>
    public async ValueTask UnpublishAllMediaAsync()
    {
        var room = Room();
        foreach (var sid in room.PublicationSidSnapshot(this))
        {
            var pub = room.FindPublication(sid);
            var media = pub?.Media ?? SfuMedia.Audio;
            var rung = pub?.Rung;
            var kind = pub?.Kind;
            var stopped = _recordings?.HandleUnpublish(RoomName!, sid);
            if (stopped is not null)
                await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                    SfuLines.Recording(stopped.Id, sid, "stopped"));
            room.Unpublish(this, sid);
            await RoomRelay.BroadcastAsync(_rooms, RoomName!,
                SfuLines.Unpublished(Name, sid, media, rung, kind));
        }
    }

    /// <summary>True when the session's identity is a bot account
    /// (bot-api_20260924) — the voice-only enforcement target.</summary>
    private bool IsBot => User is { Role: UserRoles.Bot };

    /// <summary>Bots are voice-only citizens: they receive room life (chat,
    /// joins, watch) normally but never send chat, search, record, or publish
    /// video — and hold at most one live audio sid (checked at PUBLISH).
    /// Admin verbs are already refused by RequireAdmin: bot is not an admin
    /// role.</summary>
    private void RequireNotBot()
    {
        if (IsBot)
            throw new ControlLineFormatException("bots are voice-only");
    }

    /// <summary>Fire-and-forget fan-out to room mates; a gone or stalled
    /// socket must not break the auth path (same bargain as RoomBroadcaster).</summary>
    private static async Task SendSafeAsync(WebSocketSession session, string line)
    {
        try
        {
            await session.SendLineAsync(line);
        }
        catch (Exception)
        {
        }
    }

    /// <summary>The escaped publisher label for a recordings row:
    /// name%23discrim, or 'unknown' when the account is gone.</summary>
    private string PublisherLabel(long publisherUid)
    {
        var user = _identity.Users.Find(publisherUid);
        return user is null ? "unknown" : $"{Uri.EscapeDataString(user.Name)}%23{user.Discriminator}";
    }

    private ValueTask HandleBinaryAsync(ArraySegment<byte> segment)
    {
        RequireAuthenticated();
        if (!MediaEnvelope.TryRead(segment, out var envelope))
            return ValueTask.CompletedTask; // undecodable media is dropped, never parsed further

        var room = _rooms.TryGetRoom(RoomName!, out var r) ? r : null;
        if (room is null || !room.TryGetPublication(envelope.Sid, out var pub) || pub is null)
            return ValueTask.CompletedTask;
        if (pub.Publisher != this)
            return ValueTask.CompletedTask; // only the publisher injects a sid's stream

        // Recording tee (m4-vod-selfhost_20260922): envelope fields only, the
        // payload bytes pass through the reassembler untouched.
        _recordings?.Tap(RoomName!, envelope.Sid, envelope.Header, envelope.Payload);

        // Fan-out copies the whole envelope (prefix + QOVP + payload) as-is.
        return ForwardAsync(segment, pub, CancellationToken.None);
    }

    private async ValueTask ForwardAsync(ArraySegment<byte> envelope, Publication pub, CancellationToken ct)
    {
        foreach (var subscriber in pub.Subscribers.ToList())
        {
            if (subscriber is WebSocketSession ws && !ReferenceEquals(ws, this))
                await ws.SendBinaryAsync(envelope, ct);
        }
    }

    public async Task SendLineAsync(string line, CancellationToken ct = default)
    {
        _auditCapture?.Add(line);
        var bytes = System.Text.Encoding.UTF8.GetBytes(line + "\n");
        await SendAsync(bytes, WebSocketMessageType.Text, ct);
    }

    public async Task SendBinaryAsync(ArraySegment<byte> envelope, CancellationToken ct = default)
        => await SendAsync(envelope, WebSocketMessageType.Binary, ct);

    private async Task SendAsync(byte[] bytes, WebSocketMessageType type, CancellationToken ct)
        => await SendAsync(new ArraySegment<byte>(bytes), type, ct);

    private async Task SendAsync(ArraySegment<byte> segment, WebSocketMessageType type, CancellationToken ct)
    {
        await _sendGate.WaitAsync(ct);
        try
        {
            await _socket.SendAsync(segment, type, endOfMessage: true, ct);
        }
        finally
        {
            _sendGate.Release();
        }
    }

    /// <summary>Post-AUTH state backfill: MEMBERS then one PRESENCE per
    /// member, before the chat history replay.</summary>
    private async ValueTask SendPresenceBackfillAsync(CancellationToken ct)
    {
        var room = Room();
        var members = room.MemberPresence();
        await SendLineAsync(SfuLines.Members(members.Select(m => m.Name)), ct);
        foreach (var m in members)
            await SendLineAsync(SfuLines.Presence(m.Name, m.Presence.Muted, m.Presence.Deafened), ct);
        await SendLineAsync(SfuLines.Pubs(room.PublicationSnapshot()), ct);
        // Live watch session (watch-together_20260924): late joiners see the
        // stage at the current position; their player loads on click.
        var watch = _watches?.Get(room.Name);
        if (watch is not null)
        {
            await SendLineAsync(SfuLines.WatchLine(watch.RecId, watch.PosMs,
                watch.Playing ? "playing" : "paused", watch.ControllerLabel, watch.UpdatedAtMs), ct);
        }
    }

    private async Task<IReadOnlyList<ChatMessage>> ReplayHistoryAsync(CancellationToken ct)
    {
        var history = await _chat.RecentAsync(RoomName!, limit: 50);
        foreach (var msg in history)
            await SendLineAsync(SfuLines.Chat(msg.Sender, msg.TsMs, msg.Text, msg.AttributedUser, msg.Id, msg.Deleted, msg.EditedMs), ct);
        // Reaction aggregates for the replayed window (reactions_20260929):
        // one REACTIONS row per (message, emoji) that has any — the client
        // renders chips from these, then live-updates via REACTED/UNREACTED.
        var ids = history.Select(m => m.Id).ToArray();
        foreach (var row in _reactions!.ForMessages(ids))
            await SendLineAsync(SfuLines.Reactions(row.MessageId, row.Summary.Emoji,
                row.Summary.Count, row.Summary.Names), ct);
        return history;
    }

    private Room Room()
        => _rooms.TryGetRoom(RoomName!, out var room) && room is not null
            ? room
            : throw new InvalidOperationException($"room '{RoomName}' is gone");

    private void RequireNotJoined()
    {
        if (Joined)
            throw new InvalidOperationException("already joined a room");
    }

    private void RequireJoined()
    {
        if (!Joined)
            throw new InvalidOperationException("JOIN a room first");
    }

    private void RequireAuthenticated()
    {
        RequireJoined();
        if (!Authenticated)
            throw new InvalidOperationException("AUTH required");
    }

    /// <summary>Per-channel permission gate (channel-permissions_20260923):
    /// the session's effective role must meet the room's threshold for the
    /// action. Anonymous sessions sit at the member floor. No-op when the
    /// store is absent (compositions without SQLite).</summary>
    private void RequireAllowed(bool post)
    {
        if (_roomAccess is null) return;
        // Anonymous sessions sit at the member floor — the floor gates them
        // like any member, it does not exempt them.
        var effective = User is null
            ? RoomAccess.Member
            : _roomAccess.EffectiveRole(RoomName!, User.Id);
        var min = post ? _roomAccess.Settings(RoomName!).PostMin : _roomAccess.Settings(RoomName!).VoiceMin;
        if (RoomAccess.Rank(effective) < RoomAccess.Rank(min))
            throw new ControlLineFormatException("not allowed here");
    }

    /// <summary>Changing settings or granting room roles requires an
    /// effective room admin (account owner/admin fold in, per-room grants
    /// count).</summary>
    private void RequireRoomAdmin(string room)
    {
        if (_roomAccess is null || User is null)
            throw new ControlLineFormatException("not allowed here");
        if (RoomAccess.Rank(_roomAccess.EffectiveRole(room, User.Id)) < RoomAccess.Rank(RoomAccess.Admin))
            throw new ControlLineFormatException("not allowed here");
    }

    private static async Task SafeSendLineAsync(WebSocketSession session, string line)
    {
        try
        {
            await session.SendLineAsync(line);
        }
        catch (Exception)
        {
        }
    }

    /// <summary>Missing k=v keys are a formatting error, never a crash.</summary>
    private static string RequireArg(ControlLine control, string key)
    {
        if (!control.Args.TryGetValue(key, out var value))
            throw new ControlLineFormatException($"missing argument '{key}'");
        return value;
    }

    private static bool ParseFlag(ControlLine control, string key)
    {
        if (!control.Args.TryGetValue(key, out var raw))
            throw new ControlLineFormatException($"PRESENCE requires {key}=true|false");
        return raw switch
        {
            "true" => true,
            "false" => false,
            _ => throw new ControlLineFormatException($"PRESENCE {key} '{raw}' is not true|false"),
        };
    }

    private static byte ParseSid(ControlLine control)
    {
        if (control.Positional.Count < 1 || !byte.TryParse(control.Positional[0], out var sid))
            throw new ControlLineFormatException("valid sid required");
        return sid;
    }

    public async ValueTask DisposeAsync()
    {
        _rooms.Leave(this);
        _sendGate.Dispose();
        if (_socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
        {
            try
            {
                await _socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "server closing", CancellationToken.None);
            }
            catch (WebSocketException)
            {
            }
        }
    }
}
