using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Dapper;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Qord.Sfu;
using Qord.Sfu.Auth;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// OIDC HTTP loopback (oidc-signup_20260922 phase 2): the /auth surface driven
// end to end against the stub IdP over real HTTP, plus the resulting session
// over a real WebSocket. Pins:
//
//   GET /auth/methods        -> {"providers":[...]} (empty when OIDC off)
//   GET /auth/oidc/login     -> 302 to the IdP authorize URL (state+nonce)
//   GET /auth/oidc/callback  -> 302 /auth/oidc/complete.html#session=ses_...
//                               (bad state / nonce mismatch -> 400)
//
// Account resolution: known identity -> sign in; verified email matching an
// existing user -> link; otherwise member account (name#discrim) + link.
// Unverified claims never link, never match, never seed the account email.
// OIDC sessions carry no room grant — the WS AUTH semantics are track-1's,
// unchanged (room membership still comes from an invite).
public class OidcHttpLoopbackTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-oidc-{Guid.NewGuid():N}.db");
    private readonly StubOidcProvider _idp = new();
    private readonly List<ClientWebSocket> _sockets = new();
    private readonly HttpClient _http = new(new HttpClientHandler { AllowAutoRedirect = false });
    private SfuHost? _host;

    /// <summary>Starts the SFU host with OIDC configured against the stub IdP
    /// (or off) and returns its base URL.</summary>
    private async Task<string> StartHostAsync(bool enabled)
    {
        OidcOptions options;
        if (!enabled)
        {
            options = OidcOptions.FromConfiguration(new ConfigurationBuilder().Build());
        }
        else
        {
            var issuer = await _idp.StartAsync();
            options = OidcOptions.FromConfiguration(new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["Auth:Oidc:Enabled"] = "true",
                    ["Auth:Oidc:Issuer"] = issuer,
                    ["Auth:Oidc:ClientId"] = _idp.ClientId,
                    ["Auth:Oidc:ClientSecret"] = _idp.ClientSecret,
                    ["Auth:Oidc:Label"] = "Stub",
                })
                .Build());
        }

        _host = new SfuHost(dbPath: _dbPath, oidc: options);
        return await _host.StartAsync();
    }

    /// <summary>Drives the full browser redirect chain: login -> stub
    /// authorize (auto-consent) -> callback. Returns the raw session token
    /// handed back via the complete-page redirect.</summary>
    private async Task<string> CompleteLoginAsync(string baseUrl, StubOidcProvider.Claims claims)
    {
        var login = await _http.GetAsync($"{baseUrl}/auth/oidc/login");
        Assert.Equal(HttpStatusCode.Found, login.StatusCode);
        var authorizeUrl = login.Headers.Location!.ToString();
        Assert.Contains("/authorize", authorizeUrl);

        _idp.PrepareLogin(claims);
        var consent = await _http.GetAsync(authorizeUrl);
        Assert.Equal(HttpStatusCode.Found, consent.StatusCode);

        var callbackLocation = consent.Headers.Location!.ToString();
        var callback = await _http.GetAsync(new Uri(new Uri(baseUrl), callbackLocation));
        Assert.Equal(HttpStatusCode.Found, callback.StatusCode);
        var completeUrl = callback.Headers.Location!.ToString();
        Assert.StartsWith("/auth/oidc/complete.html#session=ses_", completeUrl);
        return completeUrl["/auth/oidc/complete.html#session=".Length..];
    }

    private static StubOidcProvider.Claims Verified(string sub, string email, string name, string? nonce = null) =>
        new(sub, email, EmailVerified: true, Name: name, Nonce: nonce);

    // --- /auth/methods -----------------------------------------------------

    [Fact]
    public async Task MethodsAreEmptyWhenOidcIsDisabled()
    {
        var baseUrl = await StartHostAsync(enabled: false);

        var response = await _http.GetAsync($"{baseUrl}/auth/methods");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonDocument>();
        Assert.NotNull(body);
        Assert.Empty(body.RootElement.GetProperty("providers").EnumerateArray());
    }

    [Fact]
    public async Task MethodsAdvertiseOnlyTheProviderAndNeverTheSecret()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        var response = await _http.GetAsync($"{baseUrl}/auth/methods");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain(_idp.ClientSecret, body);

        var json = JsonDocument.Parse(body).RootElement;
        var provider = Assert.Single(json.GetProperty("providers").EnumerateArray());
        Assert.Equal("oidc", provider.GetProperty("id").GetString());
        Assert.Equal("Stub", provider.GetProperty("label").GetString());
        Assert.Equal("/auth/oidc/login", provider.GetProperty("url").GetString());
    }

    // --- /auth/methods hasOwner (fresh-install-setup_20261001) -------------

    [Fact]
    public async Task MethodsReportAFreshInstallViaHasOwner()
    {
        var baseUrl = await StartHostAsync(enabled: false);

        // First-boot issuance (Program.cs prints the token in production):
        // a row exists and is unredeemed — this is the setup-card signal.
        Assert.NotNull(_host!.EnsureBootstrapToken());

        var body = await _http.GetFromJsonAsync<JsonDocument>($"{baseUrl}/auth/methods");
        Assert.NotNull(body);
        Assert.False(body.RootElement.GetProperty("hasOwner").GetBoolean());
        Assert.Empty(body.RootElement.GetProperty("providers").EnumerateArray());
    }

    [Fact]
    public async Task MethodsReportHasOwnerAfterTheBootstrapClaim()
    {
        var baseUrl = await StartHostAsync(enabled: false);

        var boot = _host!.EnsureBootstrapToken();
        Assert.NotNull(boot);
        Assert.True(_host.Identity.Bootstrap.TryRedeem(boot!));

        var body = await _http.GetFromJsonAsync<JsonDocument>($"{baseUrl}/auth/methods");
        Assert.NotNull(body);
        Assert.True(body.RootElement.GetProperty("hasOwner").GetBoolean());
    }

    [Fact]
    public async Task MethodsReportHasOwnerOnAPreBootstrapDatabase()
    {
        var baseUrl = await StartHostAsync(enabled: false);

        // No first-boot issuance: a pre-bootstrap/legacy database has no row
        // at all, which is not a fresh install awaiting its owner.
        var body = await _http.GetFromJsonAsync<JsonDocument>($"{baseUrl}/auth/methods");
        Assert.NotNull(body);
        Assert.True(body.RootElement.GetProperty("hasOwner").GetBoolean());
        Assert.Empty(body.RootElement.GetProperty("providers").EnumerateArray());
    }

    // --- /auth/oidc/login --------------------------------------------------

    [Fact]
    public async Task LoginRedirectCarriesStateAndNonceAndNotTheSecret()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        var login = await _http.GetAsync($"{baseUrl}/auth/oidc/login");
        Assert.Equal(HttpStatusCode.Found, login.StatusCode);
        var authorizeUrl = login.Headers.Location!.ToString();
        Assert.StartsWith($"{_idp.Issuer}/authorize", authorizeUrl);
        Assert.DoesNotContain(_idp.ClientSecret, authorizeUrl);

        var query = QueryHelpers.ParseQuery(new Uri(authorizeUrl).Query);
        Assert.Equal("code", query["response_type"].ToString());
        Assert.Equal(_idp.ClientId, query["client_id"].ToString());
        Assert.Equal("openid email profile", query["scope"].ToString());
        Assert.Equal($"{baseUrl}/auth/oidc/callback", query["redirect_uri"].ToString());
        Assert.False(string.IsNullOrWhiteSpace(query["state"]));
        Assert.False(string.IsNullOrWhiteSpace(query["nonce"]));
    }

    // --- /auth/oidc/callback -----------------------------------------------

    [Fact]
    public async Task CallbackRejectsUnknownStateWithoutCreatingAccounts()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        var response = await _http.GetAsync($"{baseUrl}/auth/oidc/callback?code=x&state=forged");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal(0, CountUsers());
    }

    [Fact]
    public async Task FullFlowCreatesMemberAccountAndLiveSession()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        var session = await CompleteLoginAsync(baseUrl, Verified("108452187654", "rene@gmail.com", "rene"));

        // Member account from claims: name + auto discriminator + verified email.
        var user = Assert.Single(AllUsers());
        Assert.Equal("rene", user.Name);
        Assert.Matches("^[0-9]{4}$", user.Discriminator);
        Assert.Equal(UserRoles.Member, user.Role);
        Assert.Equal("rene@gmail.com", user.Email);

        // The identity link resolves to that account; the session token too.
        var identity = _host!.Identity.Identities.Resolve("oidc", "108452187654");
        Assert.NotNull(identity);
        Assert.Equal(user.Id, identity!.UserId);
        Assert.Equal(user.Id, _host.Identity.Sessions.Resolve(session));

        // WS AUTH semantics unchanged: the OIDC session carries no room grant,
        // so session-only auth is refused until an invite grants membership —
        // then the same session identifies the account (multi-token flow).
        var ws = await ConnectAsync(baseUrl.Replace("http://", "ws://") + "/ws");
        await SendLineAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws));
        await SendLineAsync(ws, $"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws));
        var invite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(ws, $"AUTH {invite}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        var ident = await ReadLineAsync(ws);
        Assert.StartsWith($"IDENT user={user.Id} name=rene discrim=", ident);
        await ConsumeBackfillAsync(ws);
    }

    [Fact]
    public async Task RepeatLoginResolvesTheSameAccount()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        var first = await CompleteLoginAsync(baseUrl, Verified("108452187654", "rene@gmail.com", "rene"));
        var second = await CompleteLoginAsync(baseUrl, Verified("108452187654", "rene@gmail.com", "rene"));

        Assert.Equal(1, CountUsers());
        Assert.Equal(_host!.Identity.Sessions.Resolve(first), _host.Identity.Sessions.Resolve(second));
    }

    [Fact]
    public async Task VerifiedEmailMatchingUserLinksInsteadOfCreating()
    {
        var baseUrl = await StartHostAsync(enabled: true);
        var existing = _host!.Users.Create("rene", UserRoles.Member, email: "rene@gmail.com");

        var session = await CompleteLoginAsync(baseUrl, Verified("a-different-google-sub", "rene@gmail.com", "rene"));

        Assert.Equal(1, CountUsers());
        Assert.Equal(existing.Id, _host.Identity.Sessions.Resolve(session));
        var identity = _host.Identity.Identities.Resolve("oidc", "a-different-google-sub");
        Assert.NotNull(identity);
        Assert.Equal(existing.Id, identity!.UserId);
    }

    [Fact]
    public async Task UnverifiedEmailNeverLinksOrSeedsTheAccount()
    {
        var baseUrl = await StartHostAsync(enabled: true);
        var existing = _host!.Users.Create("rene", UserRoles.Member, email: "rene@gmail.com");

        var session = await CompleteLoginAsync(baseUrl,
            new StubOidcProvider.Claims("unverified-sub", "rene@gmail.com", EmailVerified: false, "rene", Nonce: null));

        // A separate member account is created; the unverified email is not
        // stored (so no future verified login can silently match it) and the
        // pre-existing account stays unlinked.
        Assert.Equal(2, CountUsers());
        var resolvedId = _host.Identity.Sessions.Resolve(session)!.Value;
        Assert.NotEqual(existing.Id, resolvedId);
        Assert.Null(_host.Users.Find(resolvedId)!.Email);
        Assert.NotNull(_host.Identity.Identities.Resolve("oidc", "unverified-sub"));
    }

    [Fact]
    public async Task CallbackRejectsNonceMismatch()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        // The id_token carries a nonce that does not match the authorize
        // request's: the handshake must fail even though iss/aud/signature hold.
        await Assert.ThrowsAnyAsync<Xunit.Sdk.XunitException>(() =>
            CompleteLoginAsync(baseUrl, Verified("108452187654", "rene@gmail.com", "rene", nonce: "wrong-nonce")));

        Assert.Equal(0, CountUsers());
    }

    [Fact]
    public async Task PlaceholderJoinNameIsCorrectedToTheRoom()
    {
        // Review fix: an OIDC resume must JOIN under a display-name placeholder
        // (the client cannot know the account name pre-AUTH). Other members see
        // JOINED name=me — once AUTH resolves the account, the placeholder must
        // leave and the account join, or their member lists keep a phantom.
        var baseUrl = await StartHostAsync(enabled: true);
        var session = await CompleteLoginAsync(baseUrl, Verified("108452187654", "rene@gmail.com", "rene"));

        var observer = await ConnectAsync(baseUrl.Replace("http://", "ws://") + "/ws");
        await SendLineAsync(observer, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(observer));
        var invite = _host!.Invites.Mint("general", maxUses: 5);
        await SendLineAsync(observer, $"AUTH {invite}");
        Assert.Equal("OK", await ReadLineAsync(observer));
        await ConsumeBackfillAsync(observer);

        var ws = await ConnectAsync(baseUrl.Replace("http://", "ws://") + "/ws");
        await SendLineAsync(ws, "JOIN general name=me");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.Equal("JOINED name=me", await ReadLineAsync(observer));

        await SendLineAsync(ws, $"AUTH {session}");
        Assert.StartsWith("ERR reason=", await ReadLineAsync(ws)); // no membership yet

        // The correction: the placeholder leaves, the account joins.
        Assert.Equal("LEFT name=me", await ReadLineAsync(observer));
        Assert.Matches("^JOINED name=rene user=[0-9]+ discrim=[0-9]{4}$", await ReadLineAsync(observer));

        // Membership via invite still completes the unchanged multi-token flow.
        var roomInvite = _host.Invites.Mint("general", maxUses: 1);
        await SendLineAsync(ws, $"AUTH {roomInvite}");
        Assert.Equal("OK", await ReadLineAsync(ws));
        Assert.StartsWith("IDENT user=", await ReadLineAsync(ws));
        await ConsumeBackfillAsync(ws);
    }

    // --- OIDC popup mode (federation-client_20260928 phase 3) --------------

    [Fact]
    public async Task PopupLoginBindsOpenerAndReturnsPopupModeRedirect()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        // The foreign qord page opens the login with its own origin; the
        // handshake binds it into the pending state so only the callback can
        // echo it back.
        var login = await _http.GetAsync(
            $"{baseUrl}/auth/oidc/login?opener={Uri.EscapeDataString("https://app.example")}");
        Assert.Equal(HttpStatusCode.Found, login.StatusCode);

        _idp.PrepareLogin(Verified("108452187654", "rene@gmail.com", "rene"));
        var consent = await _http.GetAsync(login.Headers.Location!.ToString());
        Assert.Equal(HttpStatusCode.Found, consent.StatusCode);
        var callback = await _http.GetAsync(new Uri(new Uri(baseUrl), consent.Headers.Location!.ToString()));
        Assert.Equal(HttpStatusCode.Found, callback.StatusCode);
        var completeUrl = callback.Headers.Location!.ToString();

        // Popup mode rides the fragment: the consent page reads popup + opener
        // and never auto-stores — the session leaves only via an explicit
        // postMessage to the exact opener origin.
        Assert.StartsWith("/auth/oidc/complete.html#session=ses_", completeUrl);
        Assert.Contains("popup=1", completeUrl);
        Assert.Contains($"opener={Uri.EscapeDataString("https://app.example")}", completeUrl);
    }

    [Fact]
    public async Task MalformedOpenerIsRefusedAndEmptyOpenerIsClassic()
    {
        var baseUrl = await StartHostAsync(enabled: true);

        // Non-http(s) "origins" and origin+path are refused — the opener is
        // a postMessage target, never free-form text.
        var js = await _http.GetAsync($"{baseUrl}/auth/oidc/login?opener=javascript%3Aalert%281%29");
        Assert.Equal(HttpStatusCode.BadRequest, js.StatusCode);
        var pathed = await _http.GetAsync(
            $"{baseUrl}/auth/oidc/login?opener={Uri.EscapeDataString("https://app.example/evil")}");
        Assert.Equal(HttpStatusCode.BadRequest, pathed.StatusCode);

        // No opener at all stays the classic same-origin flow.
        var classic = await _http.GetAsync($"{baseUrl}/auth/oidc/login");
        Assert.Equal(HttpStatusCode.Found, classic.StatusCode);
    }

    // --- plumbing -----------------------------------------------------------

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
        for (var i = 0; i < count; i++)
            Assert.StartsWith("PRESENCE name=", await ReadLineAsync(ws));
        Assert.StartsWith("PUBS", await ReadLineAsync(ws));
        Assert.StartsWith("HISTORY_DONE room=", await ReadLineAsync(ws)); // burst terminator (history-pagination_20261005)
    }

    private IReadOnlyList<QordUser> AllUsers()
    {
        using var connection = new SqliteConnection(
            new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        return connection.Query<QordUser>(
            "SELECT id AS Id, name AS Name, discrim AS Discriminator, role AS Role, email AS Email, created_ms AS CreatedMs FROM users ORDER BY id").ToList();
    }

    private long CountUsers()
    {
        using var connection = new SqliteConnection(
            new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        return connection.ExecuteScalar<long>("SELECT COUNT(*) FROM users");
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        foreach (var ws in _sockets)
            ws.Dispose();
        if (_host is not null)
            await _host.DisposeAsync();
        await _idp.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
