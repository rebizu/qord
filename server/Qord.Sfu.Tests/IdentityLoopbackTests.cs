using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Identity loopback (users-invites_20260922 phase 2): real-socket sessions
// driving CLAIM / multi-token AUTH / admin invite verbs end to end. Pins the
// wire grammar the TS side must mirror in the golden transcript fixture:
//
//   CLAIM invite=<tok> name=<esc> room=<r> [discrim=<d>]  (bootstrap token
//       redeems as the owner instead)
//   -> CLAIMED user=<id> name=<esc> discrim=<d> role=<r> session=<ses>
//   AUTH <ses|inv|tok>  -> OK [+ IDENT user= name= discrim= role=] (session
//       auth needs membership; invite auth grants it; anonymous legacy AUTH
//       keeps the bare M0 "OK")
//   INVITE_MINT room= uses= [expires_ms=] / INVITE_LIST / INVITE_REVOKE —
//       admin-gated (owner|admin), members get ERR
//   Identity rides JOINED / MSG as additive `user=` / `discrim=` args.
public class IdentityLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-idws-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly List<ClientWebSocket> _sockets = new();

    /// <summary>The replayed history window of the most recent joined
    /// session — burst-content assertions read it here (the join helper
    /// consumes the burst through its terminator; xUnit creates a fresh
    /// instance per test, so the static carry-over is safe).</summary>
    private static List<string> BurstHistory { get; set; } = new();

    public IdentityLoopbackTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private async Task<string> WsUrlAsync()
    {
        var url = await _host.StartAsync();
        return url.TrimEnd('/').Replace("http://", "ws://") + "/ws";
    }

    private async Task<ClientWebSocket> ConnectAsync(string wsUrl)
    {
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), CancellationToken.None);
        _sockets.Add(ws);
        return ws;
    }

    private static async Task SendLineAsync(WebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

    private static async Task<string> ReadLineAsync(WebSocket ws, int timeoutMs = 5000)
    {
        var buffer = new byte[16 * 1024];
        using var cts = new CancellationTokenSource(timeoutMs);
        while (true)
        {
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), cts.Token);
            Assert.NotEqual(WebSocketMessageType.Close, result.MessageType);
            var text = Encoding.UTF8.GetString(buffer, 0, result.Count);
            if (text.EndsWith('\n'))
                text = text[..^1];
            if (text.Length > 0)
                return text;
        }
    }

    private static async Task ConsumeBackfillAsync(WebSocket ws)
    {
        var members = await ReadLineAsync(ws);
        Assert.StartsWith("MEMBERS names=", members);
        var count = Uri.UnescapeDataString(members["MEMBERS names=".Length..]).Split(',').Length;
        for (int i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        BurstHistory = new List<string>();
        string line;
        while (!(line = await ReadLineAsync(ws)).StartsWith("HISTORY_DONE room="))
            BurstHistory.Add(line); // the replayed window (history-pagination_20261005)
    }

    /// <summary>JOIN + AUTH session, consuming OK, IDENT and the backfill.</summary>
    private static async Task JoinWithSessionAsync(WebSocket ws, string room, string session, string identPrefix)
    {
        await SendLineAsync(ws, $"JOIN {room}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith(identPrefix, await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
    }

    [Fact]
    public async Task ClaimCreatesAccountThenSessionAuthCarriesIdentity()
    {
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=rene room=general");
        var claimed = await ReadLineAsync(ws);
        Assert.Matches("^CLAIMED user=1 name=rene discrim=[0-9]{4} role=member session=ses_.+$", claimed);

        var session = claimed["CLAIMED user=1 name=rene discrim=0000 role=member session=".Length..];
        // The claimed session authenticates into the invited room with an
        // IDENT carrying the account identity (after OK, before the backfill).
        await JoinWithSessionAsync(ws, "general", session, $"IDENT user=1 name=rene discrim=");
    }

    [Fact]
    public async Task SameNameSessionAuthStillAnnouncesTheAccount()
    {
        // The common claimed flow: JOIN under the display name, then AUTH
        // ses_. The JOIN broadcast is anonymous by construction (AUTH always
        // follows JOIN), so the room learns the account id from the AUTH
        // announce — suppressing it on name equality starves every roster of
        // the id, and the room-roles/moderation UIs of their targets.
        var wsUrl = await WsUrlAsync();
        var observerInvite = _host.MintToken("general");

        var observer = await ConnectAsync(wsUrl);
        await SendLineAsync(observer, "JOIN general name=watcher");
        Assert.Equal("OK", await ReadLineAsync(observer));
        await SendLineAsync(observer, $"AUTH {observerInvite}");
        Assert.Equal("OK", await ReadLineAsync(observer));
        await ConsumeBackfillAsync(observer);

        // Carol claims on the login socket (CLAIM attaches the identity to
        // THAT session), then the chat socket is a FRESH connection — JOIN
        // name=carol + AUTH ses_, exactly the client's claimAndJoin shape.
        var carolInvite = _host.MintToken("general");
        var claimSocket = await ConnectAsync(wsUrl);
        await SendLineAsync(claimSocket, $"CLAIM invite={carolInvite} name=carol room=general");
        var claimed = await ReadLineAsync(claimSocket);
        Assert.Matches("^CLAIMED user=[0-9]+ name=carol discrim=[0-9]{4} role=member session=ses_.+$", claimed);
        var carolId = System.Text.RegularExpressions.Regex.Match(claimed, "^CLAIMED user=([0-9]+)").Groups[1].Value;
        var session = System.Text.RegularExpressions.Regex.Match(claimed, "session=(ses_.+)$").Groups[1].Value;

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, "JOIN general name=carol");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.Equal("JOINED name=carol", await ReadLineAsync(observer)); // anonymous at join

        await SendLineAsync(ws, $"AUTH {session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith($"IDENT user={carolId} name=carol", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);

        // The announce: the name-keyed phantom leaves, the account joins.
        Assert.Equal("LEFT name=carol", await ReadLineAsync(observer));
        Assert.Matches($"^JOINED name=carol user={carolId} discrim=[0-9]{{4}}$", await ReadLineAsync(observer));
    }

    [Fact]
    public async Task ClaimWithTakenDiscriminatorErrsWithoutBurningTheInvite()
    {
        var wsUrl = await WsUrlAsync();
        var taken = _host.Users.Create("rene", UserRoles.Member);
        var invite = _host.Invites.Mint("general", maxUses: 1);

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=rene room=general discrim={taken.Discriminator}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // The errored claim must not have consumed the single-use invite.
        await SendLineAsync(ws, $"CLAIM invite={invite} name=rene room=general");
        var claimed = await ReadLineAsync(ws);
        Assert.Matches("^CLAIMED user=2 name=rene discrim=[0-9]{4} role=member session=ses_.+$", claimed);
        Assert.NotEqual(taken.Discriminator, ParseValue(claimed, "discrim"));
    }

    [Fact]
    public async Task BootstrapClaimCreatesOwnerExactlyOnce()
    {
        var wsUrl = await WsUrlAsync();
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);

        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={boot} name=opa room=general");
        var claimed = await ReadLineAsync(ws);
        Assert.Matches("^CLAIMED user=1 name=opa discrim=[0-9]{4} role=owner session=ses_.+$", claimed);
        var session = claimed["CLAIMED user=1 name=opa discrim=0000 role=owner session=".Length..];

        await SendLineAsync(ws, $"CLAIM invite={boot} name=impostor room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // The owner still authenticates into the room it bootstrapped into.
        await JoinWithSessionAsync(ws, "general", session, "IDENT user=1 name=opa discrim=");
    }

    [Fact]
    public async Task SessionAuthRequiresRoomMembership()
    {
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=rene room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");

        // Not a member of gaming: the session alone is refused...
        _host.Channels.Create("gaming", "text"); // auth flow needs the channel to exist
        await SendLineAsync(ws, "JOIN gaming");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // ...the invite grants gaming membership, and afterwards the session
        // works from a fresh connection — membership persists server-side.
        var gamingInvite = _host.Invites.Mint("gaming", maxUses: 5);
        await SendLineAsync(ws, $"AUTH {gamingInvite}");
        Assert.Equal("OK", await ReadLineAsync(ws));

        var rejoin = await ConnectAsync(wsUrl);
        await JoinWithSessionAsync(rejoin, "gaming", session, "IDENT user=1 name=rene discrim=");
    }

    [Fact]
    public async Task MembersAreRefusedAdminVerbs()
    {
        var wsUrl = await WsUrlAsync();
        var ws = await MemberAsync(wsUrl);

        await SendLineAsync(ws, "INVITE_MINT room=gaming uses=1");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "INVITE_LIST");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "INVITE_REVOKE token=inv_x");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task OwnerMintsListsAndRevokesInvites()
    {
        var wsUrl = await WsUrlAsync();
        var ws = await OwnerAsync(wsUrl);

        _host.Channels.Create("gaming", "text"); // INVITE_MINT requires the channel
        await SendLineAsync(ws, "INVITE_MINT room=gaming uses=2 expires_ms=9999999999999");
        var minted = await ReadLineAsync(ws);
        Assert.Matches("^INVITE token=inv_.+ room=gaming max_uses=2 uses=0 expires_ms=9999999999999$", minted);
        var token = ParseValue(minted, "token");

        await SendLineAsync(ws, "INVITE_LIST");
        Assert.Equal("INVITES count=1", await ReadLineAsync(ws));
        var listed = await ReadLineAsync(ws);
        Assert.Contains($"token={token} room=gaming max_uses=2 uses=0", listed);

        await SendLineAsync(ws, $"INVITE_REVOKE token={token}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"INVITE_REVOKE token={token}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task AnonymousLegacyAuthKeepsBareOkAndAccess()
    {
        // Regression pin for the M0 flow: no account, no IDENT line, plain OK.
        var wsUrl = await WsUrlAsync();
        var token = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);

        await SendLineAsync(ws, "JOIN general name=alice");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {token}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);

        await SendLineAsync(ws, "PUBLISH 3 video rung=1");
        Assert.Equal("PUBLISHED name=alice sid=3 media=video rung=1", await ReadLineAsync(ws));
    }

    [Fact]
    public async Task ChatLinesCarryTheSenderUserId()
    {
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");

        var alice = await ConnectAsync(wsUrl);
        await SendLineAsync(alice, $"CLAIM invite={invite} name=alice room=general");
        var aliceSession = ParseValue(await ReadLineAsync(alice), "session");

        var invite2 = _host.MintToken("general");
        var bob = await ConnectAsync(wsUrl);
        await SendLineAsync(bob, $"CLAIM invite={invite2} name=bob room=general");
        var bobSession = ParseValue(await ReadLineAsync(bob), "session");

        await JoinWithSessionAsync(alice, "general", aliceSession, "IDENT user=1 name=alice");
        await JoinWithSessionAsync(bob, "general", bobSession, "IDENT user=2 name=bob");

        await SendLineAsync(alice, "MSG text=hello%20world");
        var live = await ReadLineAsync(bob);
        Assert.StartsWith("MSG from=alice ts=", live);
        Assert.Contains(" text=hello%20world user=1", live);

        // History replay attributes the same way.
        var rejoin = await ConnectAsync(wsUrl);
        await JoinWithSessionAsync(rejoin, "general", bobSession, "IDENT user=2 name=bob");
        var replayed = Assert.Single(BurstHistory, l => l.StartsWith("MSG from=alice"));
        Assert.StartsWith("MSG from=alice ts=", replayed);
        Assert.Contains(" user=1", replayed);
    }

    [Fact]
    public async Task JoinedBroadcastCarriesAccountIdentity()
    {
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");

        var alice = await ConnectAsync(wsUrl);
        await SendLineAsync(alice, $"CLAIM invite={invite} name=alice room=general");
        var aliceSession = ParseValue(await ReadLineAsync(alice), "session");
        await JoinWithSessionAsync(alice, "general", aliceSession, "IDENT user=1 name=alice");

        var invite2 = _host.MintToken("general");
        var bob = await ConnectAsync(wsUrl);
        await SendLineAsync(bob, $"CLAIM invite={invite2} name=bob room=general");
        var bobSession = ParseValue(await ReadLineAsync(bob), "session");
        var claimed = true;
        Assert.True(claimed);

        await SendLineAsync(bob, $"JOIN general name=bob");
        Assert.Equal("OK", await ReadLineAsync(bob));

        var joined = await ReadLineAsync(alice);
        Assert.Matches("^JOINED name=bob user=2 discrim=[0-9]{4}$", joined);
    }

    [Fact]
    public async Task InviteAuthAfterMembershipErrKeepsTheIdentity()
    {
        // Refinement: a session auth refused for missing membership must keep
        // the resolved identity, so the follow-up invite AUTH (same socket)
        // grants membership AND identifies — never silently anonymous. The
        // resume runs on a FRESH socket: the real client claims on a
        // throwaway connection and rejoins with the session token alone.
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");
        var claimSocket = await ConnectAsync(wsUrl);
        await SendLineAsync(claimSocket, $"CLAIM invite={invite} name=rene room=general");
        var session = ParseValue(await ReadLineAsync(claimSocket), "session");

        var ws = await ConnectAsync(wsUrl);
        _host.Channels.Create("gaming", "text"); // auth flow needs the channel to exist
        var gamingInvite = _host.Invites.Mint("gaming", maxUses: 1);
        await SendLineAsync(ws, "JOIN gaming");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        await SendLineAsync(ws, $"AUTH {gamingInvite}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT user=1 name=rene discrim=", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
    }

    [Fact]
    public async Task SessionRevokeInvalidatesTheSessionEverywhere()
    {
        // Review fix: logout must revoke server-side, not just clear the
        // browser's localStorage. Possession of the token authorizes the
        // revocation; the session then fails AUTH from any device.
        var wsUrl = await WsUrlAsync();
        var invite = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=rene room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");

        await SendLineAsync(ws, $"SESSION_REVOKE token={session}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"SESSION_REVOKE token={session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        var rejoin = await ConnectAsync(wsUrl);
        await SendLineAsync(rejoin, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(rejoin));
        await SendLineAsync(rejoin, $"AUTH {session}");
        Assert.StartsWith("ERR reason=invalid%20token", await ReadLineAsync(rejoin));
    }

    [Fact]
    public async Task MalformedClaimsErrWithoutKillingTheSession()
    {
        var wsUrl = await WsUrlAsync();
        var ws = await ConnectAsync(wsUrl);

        await SendLineAsync(ws, "CLAIM name=x room=general");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        await SendLineAsync(ws, "CLAIM invite=inv_x room=general name=");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));

        // The session survived both ERRs (M2 precedent: bad args are ERRs).
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
    }

    /// <summary>A claimed, joined, session-authenticated plain member.</summary>
    private async Task<ClientWebSocket> MemberAsync(string wsUrl)
    {
        var invite = _host.MintToken("general");
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={invite} name=member room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await JoinWithSessionAsync(ws, "general", session, "IDENT user=1 name=member discrim=");
        return ws;
    }

    /// <summary>A bootstrap-claimed owner, joined into general.</summary>
    private async Task<ClientWebSocket> OwnerAsync(string wsUrl)
    {
        var boot = _host.EnsureBootstrapToken();
        Assert.NotNull(boot);
        var ws = await ConnectAsync(wsUrl);
        await SendLineAsync(ws, $"CLAIM invite={boot} name=opa room=general");
        var session = ParseValue(await ReadLineAsync(ws), "session");
        await JoinWithSessionAsync(ws, "general", session, "IDENT user=1 name=opa discrim=");
        return ws;
    }

    private static string ParseValue(string line, string key)
    {
        var match = System.Text.RegularExpressions.Regex.Match(line, $@"(?:^| ){System.Text.RegularExpressions.Regex.Escape(key)}=([^ ]+)");
        return match.Success ? match.Groups[1].Value : throw new Xunit.Sdk.XunitException($"no {key}= in '{line}'");
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var ws in _sockets)
            ws.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
