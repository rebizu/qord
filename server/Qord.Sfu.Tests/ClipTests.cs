using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Dapper;
using Qord.Sfu;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Clip store (vod-completion_20260923 phase 1): opaque clip blobs with a
// short public share id — the server never opens the bytes.
public class ClipStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-clip-{Guid.NewGuid():N}.db");
    private readonly SqliteClipStore _store;
    private readonly SqliteUserStore _users;

    public ClipStoreTests()
    {
        _store = new SqliteClipStore(_dbPath);
        _users = new SqliteUserStore(_dbPath);
    }

    [Fact]
    public void InsertRoundTripsAndJoinsUploaderLabel()
    {
        var user = _users.Create("rene", UserRoles.Member);
        var row = _store.Insert("general", recordingId: 7, uploader: user.Id, shareId: "ABCD2345",
            filePath: "/tmp/x.qov", sizeBytes: 123, durationMs: 3400,
            createdMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        Assert.True(row.Id > 0);
        Assert.Equal("general", row.Room);
        Assert.Equal(7, row.RecordingId);
        Assert.Equal("ABCD2345", row.ShareId);
        Assert.Equal(123, row.SizeBytes);
        Assert.Equal(3400, row.DurationMs);

        var byShare = _store.FindByShareId("ABCD2345");
        Assert.NotNull(byShare);
        Assert.Equal(row.Id, byShare!.Id);
        Assert.Equal("rene", byShare.UploaderName);
        Assert.Equal(user.Discriminator, byShare.UploaderDiscrim);
        Assert.Equal(_store.Find(row.Id)!.ShareId, byShare.ShareId);
    }

    [Fact]
    public void DuplicateShareIdIsRejected()
    {
        var user = _users.Create("rene", UserRoles.Member);
        _store.Insert("general", 1, user.Id, "SAME2345", "/tmp/a.qov", 1, 1, 1);
        Assert.Throws<Qord.Sfu.Storage.StorageConflictException>(
            () => _store.Insert("general", 2, user.Id, "SAME2345", "/tmp/b.qov", 1, 1, 1));
    }

    [Fact]
    public void ListByRecordingFiltersAndOrdersNewestFirst()
    {
        var user = _users.Create("rene", UserRoles.Member);
        _store.Insert("general", 1, user.Id, "AAAA2222", "/tmp/a.qov", 1, 1000, createdMs: 100);
        _store.Insert("general", 1, user.Id, "BBBB2222", "/tmp/b.qov", 2, 2000, createdMs: 200);
        _store.Insert("general", 2, user.Id, "CCCC2222", "/tmp/c.qov", 3, 3000, createdMs: 300);

        var rows = _store.ListByRecording(1);
        Assert.Equal(2, rows.Count);
        Assert.Equal("BBBB2222", rows[0].ShareId); // newest first
        Assert.Equal("AAAA2222", rows[1].ShareId);
    }

    [Fact]
    public void DeleteRemovesRow()
    {
        var user = _users.Create("rene", UserRoles.Member);
        var row = _store.Insert("general", 1, user.Id, "DELE1234", "/tmp/d.qov", 1, 1, 1);

        _store.Delete(row.Id);

        Assert.Null(_store.Find(row.Id));
        Assert.Null(_store.FindByShareId("DELE1234"));
    }

    [Fact]
    public void ClipRetentionSweepRemovesOnlyExpiredClips()
    {
        var dir = Path.Combine(Path.GetTempPath(), $"qord-clipsw-{Guid.NewGuid():N}");
        Directory.CreateDirectory(dir);
        var manager = new ClipManager(_dbPath, dir, ClipCaps.Defaults);
        var user = _users.Create("rene", UserRoles.Member);
        var old = manager.Mint("general", 1, user.Id, 1000, new byte[] { 1 });
        var fresh = manager.Mint("general", 1, user.Id, 1000, new byte[] { 2 });

        BackdateCreatedMs(old.Id, days: 3);

        Assert.Equal(1, manager.SweepExpired(retentionDays: 1, DateTimeOffset.UtcNow));
        Assert.Null(manager.Find(old.Id));
        Assert.False(File.Exists(old.FilePath));
        Assert.NotNull(manager.Find(fresh.Id));
        Assert.True(File.Exists(fresh.FilePath));
        // Retention 0 keeps everything, even far-future sweeps.
        Assert.Equal(0, manager.SweepExpired(retentionDays: 0, DateTimeOffset.UtcNow.AddDays(365)));
        Directory.Delete(dir, recursive: true);
    }

    private void BackdateCreatedMs(long id, int days)
    {
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection(
            new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Execute(
            "UPDATE clips SET created_ms = @created WHERE id = @id",
            new { id, created = DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeMilliseconds() });
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}

// Clip HTTP surface: session-authed upload/list/delete + sessionless share
// serving. Uploads are opaque byte blobs; the share id is the only key that
// serves bytes without a session.
public class ClipHttpTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-cliphttp-{Guid.NewGuid():N}.db");
    private readonly string _clipsDir = Path.Combine(Path.GetTempPath(), $"qord-cliphttp-{Guid.NewGuid():N}");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-cliphttp-{Guid.NewGuid():N}");
    private readonly RecordingManager _recordings;
    private readonly ClipManager _clips;
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public ClipHttpTests()
    {
        Directory.CreateDirectory(_clipsDir);
        Directory.CreateDirectory(_recordingsDir);
        _recordings = new RecordingManager(_dbPath, _recordingsDir, RecordingCaps.Defaults);
        _clips = new ClipManager(_dbPath, _clipsDir, new ClipCaps(MaxBytes: 1 << 20));
        _host = new SfuHost(dbPath: _dbPath, recordings: _recordings, clips: _clips);
    }

    private async Task<string> MemberSessionAsync(string name, string room)
    {
        var url = await _host.StartAsync();
        var invite = _host.Invites.Mint(room, maxUses: 5);
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(url.TrimEnd('/').Replace("http://", "ws://") + "/ws"), CancellationToken.None);
        await ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(
                $"CLAIM invite={invite} name={name} room={room}\n")),
            WebSocketMessageType.Text, true, CancellationToken.None);
        var buffer = new byte[16 * 1024];
        var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
        var line = Encoding.UTF8.GetString(buffer, 0, result.Count).TrimEnd('\n');
        Assert.StartsWith("CLAIMED", line);
        var session = line.Split(" session=")[1];
        await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
        return session;
    }

    private RecordingRow SeedRecording(string room, long publisherUid)
    {
        var rec = _recordings.Start(room, sid: 9, publisherUid, new byte[24]);
        _recordings.Tap(room, 9, new byte[] { 0x01, 0x00, 0, 0, 0, 3, 0, 0, 0, 0, 1, 2, 3 });
        _recordings.Stop(room, 9);
        return _recordings.Find(rec.Id)!;
    }

    /// <summary>Opaque clip bytes — the server must never look inside, so the
    /// tests upload deliberately meaningless bytes.</summary>
    private static byte[] ClipBytes() => [0xFF, 0x00, 1, 2, 3, 4, 5, 6, 7, 8];

    private async Task<HttpResponseMessage> UploadAsync(string token, long recordingId, byte[] bytes,
        string durationMs = "3400")
    {
        var url = $"{_host.Url}/recordings/{recordingId}/clips?token={token}&duration_ms={durationMs}";
        return await _http.PostAsync(url, new ByteArrayContent(bytes));
    }

    [Fact]
    public async Task MemberUploadsClipAndGetsShareId()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var rec = SeedRecording("general", publisherUid: 1);

        var response = await UploadAsync(session, rec.Id, ClipBytes());

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        var shareId = json.GetProperty("shareId").GetString()!;
        Assert.Matches("^[0-9A-HJ-NP-TV-Z]{8}$", shareId); // base32, no I/L/O/U

        var row = _clips.FindByShareId(shareId);
        Assert.NotNull(row);
        Assert.Equal(rec.Id, row!.RecordingId);
        Assert.Equal(ClipBytes().Length, row.SizeBytes);
        Assert.Equal(3400, row.DurationMs);
        Assert.Equal(await File.ReadAllBytesAsync(row.FilePath), ClipBytes());
    }

    [Fact]
    public async Task UploadRequiresMembershipAndKnownRecording()
    {
        await _host.StartAsync();
        var member = await MemberSessionAsync("rene", "general");
        var outsider = await MemberSessionAsync("mallory", "gaming");
        var rec = SeedRecording("general", publisherUid: 1);

        var noToken = await _http.PostAsync($"{_host.Url}/recordings/{rec.Id}/clips?duration_ms=1",
            new ByteArrayContent(ClipBytes()));
        Assert.Equal(HttpStatusCode.Forbidden, noToken.StatusCode);

        var notMember = await UploadAsync(outsider, rec.Id, ClipBytes());
        Assert.Equal(HttpStatusCode.Forbidden, notMember.StatusCode);

        var unknown = await UploadAsync(member, 99999, ClipBytes());
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Fact]
    public async Task UploadOverCapIs413()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var rec = SeedRecording("general", publisherUid: 1);
        var big = new byte[(1 << 20) + 1]; // one byte past the test cap

        var response = await UploadAsync(session, rec.Id, big);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Empty(_clips.ListByRecording(rec.Id));
    }

    [Fact]
    public async Task UploadWithoutDurationIsBadRequest()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var rec = SeedRecording("general", publisherUid: 1);

        var url = $"{_host.Url}/recordings/{rec.Id}/clips?token={session}";
        var response = await _http.PostAsync(url, new ByteArrayContent(ClipBytes()));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ShareIdServesBytesWithRangeSupportAndNoSession()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var rec = SeedRecording("general", publisherUid: 1);
        var uploaded = await UploadAsync(session, rec.Id, ClipBytes());
        var shareId = (await uploaded.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;
        var byShare = _clips.FindByShareId(shareId)!;

        var full = await _http.GetAsync($"{_host.Url}/clips/{shareId}/bytes");
        Assert.Equal(HttpStatusCode.OK, full.StatusCode);
        Assert.Equal(ClipBytes(), await full.Content.ReadAsByteArrayAsync());

        var request = new HttpRequestMessage(HttpMethod.Get, $"{_host.Url}/clips/{shareId}/bytes");
        request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 3);
        var partial = await _http.SendAsync(request);
        Assert.Equal(HttpStatusCode.PartialContent, partial.StatusCode);
        Assert.Equal(ClipBytes()[..4], await partial.Content.ReadAsByteArrayAsync());

        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/clips/ZZZZ9999/bytes")).StatusCode);
        Assert.Equal(await File.ReadAllBytesAsync(byShare.FilePath), ClipBytes()); // sanity
    }

    [Fact]
    public async Task ListingIsMemberGatedAndCarriesUploaderLabel()
    {
        await _host.StartAsync();
        var member = await MemberSessionAsync("rene", "general");
        var outsider = await MemberSessionAsync("mallory", "gaming");
        var rec = SeedRecording("general", publisherUid: 1);
        await UploadAsync(member, rec.Id, ClipBytes());

        var forbidden = await _http.GetAsync($"{_host.Url}/recordings/{rec.Id}/clips?token={outsider}");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        var listing = await _http.GetAsync($"{_host.Url}/recordings/{rec.Id}/clips?token={member}");
        Assert.Equal(HttpStatusCode.OK, listing.StatusCode);
        var rows = await listing.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(1, rows.GetArrayLength());
        Assert.StartsWith("rene#", rows[0].GetProperty("uploader").GetString());
        Assert.Equal(3400, rows[0].GetProperty("durationMs").GetInt64());
        Assert.False(string.IsNullOrEmpty(rows[0].GetProperty("shareId").GetString()));
    }

    [Fact]
    public async Task DeletePermissionMatrixAndLinkDeath()
    {
        await _host.StartAsync();
        var uploader = await MemberSessionAsync("rene", "general");
        var otherMember = await MemberSessionAsync("sam", "general");
        var rec = SeedRecording("general", publisherUid: 1);
        var first = await UploadAsync(uploader, rec.Id, ClipBytes());
        var shareId = (await first.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;
        var clipId = _clips.FindByShareId(shareId)!.Id;

        // A plain member who is not the uploader may not delete.
        Assert.Equal(HttpStatusCode.Forbidden,
            (await _http.DeleteAsync($"{_host.Url}/clips/{clipId}?token={otherMember}")).StatusCode);

        // The uploader may; the share link dies with the row.
        Assert.Equal(HttpStatusCode.OK,
            (await _http.DeleteAsync($"{_host.Url}/clips/{clipId}?token={uploader}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/clips/{shareId}/bytes")).StatusCode);
        Assert.Empty(_clips.ListByRecording(rec.Id));

        // An admin may delete someone else's clip.
        var second = await UploadAsync(uploader, rec.Id, ClipBytes());
        var secondShare = (await second.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;
        PromoteToAdmin(uploader);
        Assert.Equal(HttpStatusCode.OK,
            (await _http.DeleteAsync($"{_host.Url}/clips/{_clips.FindByShareId(secondShare)!.Id}?token={uploader}")).StatusCode);
    }

    /// <summary>Flips the account behind a session token to admin — roles are
    /// account-level (UserRoles), so the same token gains admin powers.</summary>
    private void PromoteToAdmin(string sessionToken)
    {
        var userId = _host.Identity.Sessions.Resolve(sessionToken)!.Value;
        using var connection = new Microsoft.Data.Sqlite.SqliteConnection(
            new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Execute("UPDATE users SET role = 'admin' WHERE id = @id", new { id = userId });
    }

    [Fact]
    public async Task ShareMetaServesRoomDateSizeWithoutSession()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var rec = SeedRecording("general", publisherUid: 1);
        var uploaded = await UploadAsync(session, rec.Id, ClipBytes());
        var shareId = (await uploaded.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;

        // The public player page derives room/date/size/duration from meta —
        // no session, and crucially no member identities in the payload.
        var response = await _http.GetAsync($"{_host.Url}/clips/{shareId}/meta");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var meta = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("general", meta.GetProperty("room").GetString());
        Assert.Equal(3400, meta.GetProperty("durationMs").GetInt64());
        Assert.Equal(ClipBytes().Length, meta.GetProperty("sizeBytes").GetInt64());
        Assert.True(meta.TryGetProperty("createdAt", out _));
        Assert.False(meta.TryGetProperty("uploader", out _));
        Assert.False(meta.TryGetProperty("shareId", out _));

        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/clips/ZZZZ9999/meta")).StatusCode);
    }

    [Fact]
    public async Task SharePageUnknownIdIsNotFound()
    {
        await _host.StartAsync();

        var response = await _http.GetAsync($"{_host.Url}/c/ZZZZ9999");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task UploadAndDeleteBroadcastClipEventsToTheRoom()
    {
        var url = await _host.StartAsync();
        var invite = _host.Invites.Mint("general", maxUses: 5);
        var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(url.TrimEnd('/').Replace("http://", "ws://") + "/ws"), CancellationToken.None);
        await ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(
                $"CLAIM invite={invite} name=rene room=general\n")),
            WebSocketMessageType.Text, true, CancellationToken.None);
        var claimed = await ReadLineAsync(ws, prefix: "CLAIMED");
        var session = claimed.Split(" session=")[1];
        // CLAIM grants db membership; JOIN puts the socket in the room
        // registry (reply is bare OK) and AUTH attaches the identity. The
        // CLIP waits below skip the AUTH/backfill lines by prefix.
        await SendAsync(ws, "JOIN general");
        Assert.Equal("OK", await ReadLineAsync(ws, prefix: "OK"));
        await SendAsync(ws, $"AUTH {session}");
        var rec = SeedRecording("general", publisherUid: 1);

        // The room relay must carry the minted event even though the upload
        // arrived over HTTP — same RECORDING broadcast shape, additive verb.
        await UploadAsync(session, rec.Id, ClipBytes());
        var minted = await ReadLineAsync(ws, prefix: "CLIP ");
        Assert.Contains("state=minted", minted);
        Assert.Contains($"rec={rec.Id}", minted);

        var clipId = long.Parse(minted.Split(" clip=")[1].Split(' ')[0]);
        await _http.DeleteAsync($"{_host.Url}/clips/{clipId}?token={session}");
        var deleted = await ReadLineAsync(ws, prefix: "CLIP ");
        Assert.Contains("state=deleted", deleted);

        await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
    }

    private static async Task SendAsync(ClientWebSocket ws, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await ws.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, CancellationToken.None);
    }

    private static async Task<string> ReadLineAsync(ClientWebSocket ws, string prefix)
    {
        var buffer = new byte[16 * 1024];
        var deadline = DateTime.UtcNow.AddSeconds(10);
        var text = "";
        while (DateTime.UtcNow < deadline)
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var result = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), timeout.Token);
            if (result.MessageType == WebSocketMessageType.Close)
                break;
            text = Encoding.UTF8.GetString(buffer, 0, result.Count).TrimEnd('\n');
            if (text.StartsWith(prefix))
                return text.Split('\n').First(l => l.StartsWith(prefix));
        }
        throw new TimeoutException($"no line starting with '{prefix}'; last: '{text}'");
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
            Directory.Delete(_clipsDir, recursive: true);
            Directory.Delete(_recordingsDir, recursive: true);
        }
        catch (IOException)
        {
        }
    }
}
