using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Bot HTTP admin surface (bot-api_20260924 phase 2): POST/GET/DELETE /bots,
// admin `token=` gated, mirroring the BOT_* WS verbs. The bot_ token appears
// in the POST response only — listing and revocation never echo it.
public class BotHttpTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-bothttp-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public BotHttpTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private (string Session, QordUser User) SessionFor(string role)
    {
        var user = _host.Users.Create(role == UserRoles.Owner ? "opa" : "member", role);
        return (_host.Identity.Sessions.Issue(user.Id), user);
    }

    [Fact]
    public async Task PostMintsBotAndReturnsTheTokenOnce()
    {
        await _host.StartAsync();
        var (admin, _) = SessionFor(UserRoles.Owner);

        var response = await _http.PostAsync(
            $"{_host.Url}/bots?token={admin}&name=musicbot&room=general", content: null);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var minted = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("musicbot", minted.GetProperty("name").GetString());
        Assert.Equal("general", minted.GetProperty("room").GetString());
        Assert.Matches("^[0-9]{4}$", minted.GetProperty("discrim").GetString()!);
        var token = minted.GetProperty("token").GetString();
        Assert.StartsWith("bot_", token);

        // The minted token resolves server-side (the bot can AUTH with it)...
        Assert.NotNull(_host.Bots.Resolve(token!));

        // ...and never appears on the listing surface.
        var list = await _http.GetStringAsync($"{_host.Url}/bots?token={admin}");
        Assert.DoesNotContain(token!, list);
        var rows = JsonSerializer.Deserialize<JsonElement>(list);
        Assert.Equal(1, rows.GetArrayLength());
        Assert.Equal(UserRoles.Bot, _host.Users.Find(minted.GetProperty("id").GetInt64())!.Role);
    }

    [Fact]
    public async Task DeleteRevokesAndListingFlagsIt()
    {
        await _host.StartAsync();
        var (admin, _) = SessionFor(UserRoles.Owner);
        var minted = await (await _http.PostAsync(
            $"{_host.Url}/bots?token={admin}&name=musicbot&room=general", content: null))
            .Content.ReadFromJsonAsync<JsonElement>();
        var token = minted.GetProperty("token").GetString()!;

        var delete = await _http.DeleteAsync($"{_host.Url}/bots/{minted.GetProperty("id").GetInt64()}?token={admin}");
        Assert.Equal(HttpStatusCode.OK, delete.StatusCode);
        // Already-dead and unknown bots 404.
        var reDelete = await _http.DeleteAsync($"{_host.Url}/bots/{minted.GetProperty("id").GetInt64()}?token={admin}");
        Assert.Equal(HttpStatusCode.NotFound, reDelete.StatusCode);
        var unknown = await _http.DeleteAsync($"{_host.Url}/bots/9999?token={admin}");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);

        var rows = (await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/bots?token={admin}"));
        Assert.True(rows[0].GetProperty("revoked").GetBoolean());
        Assert.Null(_host.Bots.Resolve(token));
    }

    [Fact]
    public async Task NonAdminOrMissingTokenIsForbidden()
    {
        await _host.StartAsync();
        var (member, _) = SessionFor(UserRoles.Member);

        var memberPost = await _http.PostAsync($"{_host.Url}/bots?token={member}&name=x&room=general", content: null);
        Assert.Equal(HttpStatusCode.Forbidden, memberPost.StatusCode);
        var memberGet = await _http.GetAsync($"{_host.Url}/bots?token={member}");
        Assert.Equal(HttpStatusCode.Forbidden, memberGet.StatusCode);
        var memberDelete = await _http.DeleteAsync($"{_host.Url}/bots/1?token={member}");
        Assert.Equal(HttpStatusCode.Forbidden, memberDelete.StatusCode);

        // Bogus and missing tokens never mint.
        var bogus = await _http.PostAsync($"{_host.Url}/bots?token=ses_nope&name=x&room=general", content: null);
        Assert.Equal(HttpStatusCode.Forbidden, bogus.StatusCode);
        var missing = await _http.PostAsync($"{_host.Url}/bots?name=x&room=general", content: null);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        Assert.Empty(_host.Bots.List());
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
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
