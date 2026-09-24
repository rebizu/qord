using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Edit HTTP surface (clip-editor_20260924 phase 2): the edit-decision list
// is pure JSON metadata on the server — POST/GET/PUT/DELETE /edits, session
// token gated. Membership gates create/list/read; save/delete need the
// owning user or an account admin. The server validates the body is JSON
// under the cap and stores it verbatim (envelope-only: it never interprets
// media semantics inside the EDL).
public class EditHttpTests : IAsyncDisposable
{
    private const string SampleEdl = """
        {"lanes":{"video":1,"audio":1},"segments":[{"lane":{"kind":"video","index":0},
        "source":{"kind":"recording","id":3},"fromUs":0,"toUs":5000000,"startUs":0}]}
        """;

    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-edithttp-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public EditHttpTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private (string Session, QordUser User) SessionFor(string name, string role, string room = "general")
    {
        var user = _host.Users.Create(name, role);
        _host.Users.AddMembership(user.Id, room);
        return (_host.Identity.Sessions.Issue(user.Id), user);
    }

    private async Task<JsonElement> CreateEditAsync(string token, string title = "my edit")
    {
        var response = await _http.PostAsync(
            $"{_host.Url}/edits?token={token}&room=general&title={title}",
            new StringContent(SampleEdl, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    [Fact]
    public async Task PostCreatesEditAndRoundTrips()
    {
        await _host.StartAsync();
        var (member, _) = SessionFor("rene", UserRoles.Member);

        var minted = await CreateEditAsync(member);
        Assert.True(minted.GetProperty("id").GetInt64() > 0);
        Assert.Equal("general", minted.GetProperty("room").GetString());

        // The full row returns the EDL JSON verbatim.
        var editId = minted.GetProperty("id").GetInt64();
        var full = await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/edits/{editId}?token={member}");
        Assert.Equal("my edit", full.GetProperty("title").GetString());
        Assert.Contains("5000000", full.GetProperty("edl").GetString());

        // The listing carries titles + owner labels, not the whole EDL.
        var list = await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/edits?token={member}&room=general");
        Assert.Equal(1, list.GetArrayLength());
        Assert.Equal("my edit", list[0].GetProperty("title").GetString());
        Assert.StartsWith("rene#", list[0].GetProperty("owner").GetString());
    }

    [Fact]
    public async Task SaveNeedsOwnerOrAdminDeleteMatches()
    {
        await _host.StartAsync();
        var (ownerSession, _) = SessionFor("rene", UserRoles.Member);
        var (otherSession, _) = SessionFor("mallory", UserRoles.Member);
        var (adminSession, _) = SessionFor("opa", UserRoles.Owner);
        var minted = await CreateEditAsync(ownerSession);
        var editId = minted.GetProperty("id").GetInt64();

        var putUrl = $"{_host.Url}/edits/{editId}?token=";
        // Another member cannot save or delete someone else's edit.
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.PutAsync($"{putUrl}{otherSession}", new StringContent(SampleEdl, System.Text.Encoding.UTF8, "application/json"))).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.DeleteAsync($"{putUrl}{otherSession}")).StatusCode);

        // The owner saves; an account admin may delete it.
        var saved = await _http.PutAsync($"{putUrl}{ownerSession}",
            new StringContent("""{"lanes":{"video":2,"audio":0},"segments":[]}""",
                System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var reread = await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/edits/{editId}?token={ownerSession}");
        Assert.Contains("video\":2", reread.GetProperty("edl").GetString());

        var adminDelete = await _http.DeleteAsync($"{putUrl}{adminSession}");
        Assert.Equal(HttpStatusCode.OK, adminDelete.StatusCode);
        var gone = await _http.GetAsync($"{_host.Url}/edits/{editId}?token={ownerSession}");
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        var reDelete = await _http.DeleteAsync($"{putUrl}{adminSession}");
        Assert.Equal(HttpStatusCode.NotFound, reDelete.StatusCode);
    }

    [Fact]
    public async Task MembershipGatesAndBadBodiesAreRefused()
    {
        await _host.StartAsync();
        var (member, _) = SessionFor("rene", UserRoles.Member);
        var (outsider, _) = SessionFor("mallory", UserRoles.Member, room: "gaming");
        var minted = await CreateEditAsync(member);
        var editId = minted.GetProperty("id").GetInt64();

        // Unknown/bogus tokens never pass.
        var denied = await _http.GetAsync($"{_host.Url}/edits/{editId}?token=ses_nope");
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);

        // Another room's member cannot read the edit; their POST into a room
        // they are not a member of is refused too.
        var outsiderGet = await _http.GetAsync($"{_host.Url}/edits/{editId}?token={outsider}");
        Assert.Equal(HttpStatusCode.Forbidden, outsiderGet.StatusCode);
        var outsiderPost = await _http.PostAsync($"{_host.Url}/edits?token={outsider}&room=general&title=x",
            new StringContent(SampleEdl, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Forbidden, outsiderPost.StatusCode);

        // Malformed EDL JSON and missing room are 400s, never crashes.
        var malformed = await _http.PostAsync($"{_host.Url}/edits?token={member}&room=general&title=x",
            new StringContent("{not json", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        var oversize = await _http.PostAsync($"{_host.Url}/edits?token={member}&room=general&title=x",
            new StringContent(new string('x', 70_000), System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, oversize.StatusCode);
        var noRoom = await _http.PostAsync($"{_host.Url}/edits?token={member}&title=x",
            new StringContent(SampleEdl, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, noRoom.StatusCode);

        // Nothing was created by the refused posts.
        var list = await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/edits?token={member}&room=general");
        Assert.Equal(1, list.GetArrayLength());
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
