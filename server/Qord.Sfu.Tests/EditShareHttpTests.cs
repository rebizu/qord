using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Edit sharing (editor-share-mix_20261001 phase 1): POST /edits/{id}/share
// mints — idempotently — the edit's public share id (8-char Crockford
// base32, clip-share precedent); the owning user or an account admin may
// mint. GET /edits/share/{share} resolves { room, name, edl } for members
// of the edit's room — membership is the gate, and the payload carries no
// identities (clip-meta precedent). Deleting the edit kills its share
// (resolve 404s), like the /edit/{id} page.
public class EditShareHttpTests : IAsyncDisposable
{
    private const string SampleEdl = """
        {"lanes":{"video":1,"audio":1},"segments":[{"lane":{"kind":"video","index":0},
        "source":{"kind":"recording","id":3},"fromUs":0,"toUs":5000000,"startUs":0}]}
        """;

    private const string Crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-editshare-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public EditShareHttpTests()
    {
        _host = new SfuHost(dbPath: _dbPath);
    }

    private (string Session, QordUser User) SessionFor(string name, string role, string room = "general")
    {
        var user = _host.Users.Create(name, role);
        _host.Users.AddMembership(user.Id, room);
        return (_host.Identity.Sessions.Issue(user.Id), user);
    }

    private async Task<(long Id, JsonElement Row)> CreateEditAsync(string token, string title = "my edit")
    {
        var response = await _http.PostAsync(
            $"{_host.Url}/edits?token={token}&room=general&title={title}",
            new StringContent(SampleEdl, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var row = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (row.GetProperty("id").GetInt64(), row);
    }

    [Fact]
    public async Task MintIsIdempotentAndOwnerOrAdminGated()
    {
        await _host.StartAsync();
        var (owner, _) = SessionFor("rene", UserRoles.Member);
        var (other, _) = SessionFor("mallory", UserRoles.Member);
        var (admin, _) = SessionFor("opa", UserRoles.Owner);
        var (editId, _) = await CreateEditAsync(owner);

        // The owner mints an 8-char Crockford share id.
        var minted = await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token={owner}", null);
        Assert.Equal(HttpStatusCode.OK, minted.StatusCode);
        var share = (await minted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("share").GetString();
        Assert.NotNull(share);
        Assert.Equal(8, share.Length);
        Assert.All(share, c => Assert.Contains(c, Crockford));

        // Minting again — by the owner or an account admin — returns the
        // SAME share, never a second id.
        var again = await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token={owner}", null);
        Assert.Equal(share, (await again.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("share").GetString());
        var adminMint = await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token={admin}", null);
        Assert.Equal(HttpStatusCode.OK, adminMint.StatusCode);
        Assert.Equal(share, (await adminMint.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("share").GetString());

        // Another member cannot mint someone else's edit; a bogus token is
        // refused the same way; an unknown edit 404s.
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token={other}", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token=ses_nope", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.PostAsync($"{_host.Url}/edits/999999/share?token={owner}", null)).StatusCode);
    }

    [Fact]
    public async Task ResolveGatesMembershipAndOmitsIdentities()
    {
        await _host.StartAsync();
        var (owner, _) = SessionFor("rene", UserRoles.Member);
        var (joiner, _) = SessionFor("joiner", UserRoles.Member);
        var (other, _) = SessionFor("mallory", UserRoles.Member, room: "gaming");
        var (editId, _) = await CreateEditAsync(owner);
        var minted = await _http.PostAsync($"{_host.Url}/edits/{editId}/share?token={owner}", null);
        var share = (await minted.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("share").GetString();

        // A member of the edit's room resolves the replay payload: room,
        // title, EDL — and NO identity fields (clip-meta precedent).
        var resolved = await _http.GetAsync($"{_host.Url}/edits/share/{share}?token={joiner}");
        Assert.Equal(HttpStatusCode.OK, resolved.StatusCode);
        var payload = await resolved.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("general", payload.GetProperty("room").GetString());
        Assert.Equal("my edit", payload.GetProperty("name").GetString());
        Assert.Contains("5000000", payload.GetProperty("edl").GetString());
        Assert.False(payload.TryGetProperty("owner", out _));
        Assert.False(payload.TryGetProperty("userId", out _));

        // A member of another room, a bogus token: 403. Unknown share: 404.
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.GetAsync($"{_host.Url}/edits/share/{share}?token={other}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.GetAsync($"{_host.Url}/edits/share/{share}?token=ses_nope")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/edits/share/ZZZZZZZZ?token={owner}")).StatusCode);

        // Deleting the edit kills its share link (resolve 404s).
        Assert.Equal(HttpStatusCode.OK, (await _http.DeleteAsync($"{_host.Url}/edits/{editId}?token={owner}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/edits/share/{share}?token={owner}")).StatusCode);
    }

    [Fact]
    public void ShareColumnMigratesInPlaceAndConflictsSurface()
    {
        // A pre-share database (the clip-editor-era edits shape) migrates in
        // place — on its OWN file: the host's constructor already migrated
        // this test class's database. The store opens, old rows survive,
        // sharing works.
        var legacyPath = Path.Combine(Path.GetTempPath(), $"qord-editshare-legacy-{Guid.NewGuid():N}.db");
        try
        {
            var raw = new SqliteConnectionStringBuilder { DataSource = legacyPath }.ToString();
            using (var connection = new SqliteConnection(raw))
            {
                connection.Open();
                connection.Execute("""
                    CREATE TABLE users (
                        id       INTEGER PRIMARY KEY AUTOINCREMENT,
                        name     TEXT NOT NULL,
                        discrim  TEXT NOT NULL,
                        role     TEXT NOT NULL,
                        created_ms INTEGER NOT NULL
                    );
                    CREATE TABLE edits (
                        id         INTEGER PRIMARY KEY AUTOINCREMENT,
                        room       TEXT NOT NULL,
                        user_id    INTEGER NOT NULL REFERENCES users(id),
                        title      TEXT NOT NULL,
                        edl        TEXT NOT NULL,
                        created_ms INTEGER NOT NULL,
                        updated_ms INTEGER NOT NULL
                    );
                    INSERT INTO users (id, name, discrim, role, created_ms)
                    VALUES (1, 'legacy', '0001', 'member', 1);
                    INSERT INTO edits (room, user_id, title, edl, created_ms, updated_ms)
                    VALUES ('general', 1, 'legacy', '{}', 1, 1);
                    """);
            }

            var store = new SqliteEditStore(legacyPath);
            var legacy = store.Find(1);
            Assert.NotNull(legacy);
            Assert.Null(legacy.Share);

            // Setting a share works on the migrated column; reading it back
            // by share finds the row.
            Assert.True(store.SetShare(1, "02345678"));
            Assert.Equal("02345678", store.Find(1)!.Share);
            Assert.Equal(1, store.FindByShare("02345678")!.Id);
            Assert.Null(store.FindByShare("ZZZZZZZZ"));

            // A duplicate share id surfaces as the neutral storage conflict
            // — the endpoint remints instead of crashing.
            var second = store.Create("general", 1, "second", "{}");
            Assert.Throws<StorageConflictException>(() => store.SetShare(second.Id, "02345678"));

            // Overwriting an edit's own share is legal (mint-retry path).
            Assert.True(store.SetShare(1, "99999999"));
            Assert.Equal(1, store.FindByShare("99999999")!.Id);
        }
        finally
        {
            try
            {
                File.Delete(legacyPath);
            }
            catch (IOException)
            {
            }
        }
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
