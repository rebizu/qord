using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Xunit;
using Qord.Sfu;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Upload HTTP surface (chat-uploads_20261005 phase 2): opaque client-declared
// blobs — POST is member-gated with a byte cap, GET /u/{share}/{tail} is
// sessionless range-served with the stored content type verbatim, DELETE is
// uploader-or-account-admin. The server never sniffs content; the filename is
// sanitized to a basename and stored as declared.
public class UploadHttpTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-uphttp-{Guid.NewGuid():N}.db");
    private readonly string _uploadsDir = Path.Combine(Path.GetTempPath(), $"qord-uphttp-{Guid.NewGuid():N}");
    private readonly UploadManager _uploads;
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public UploadHttpTests()
    {
        Directory.CreateDirectory(_uploadsDir);
        _uploads = new UploadManager(new SqliteUploadStore(_dbPath), _uploadsDir, 1 << 20);
        _host = new SfuHost(dbPath: _dbPath, uploads: _uploads);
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

    private Task<HttpResponseMessage> UploadAsync(string token, byte[] bytes,
        string filename = "shot one.png", string contentType = "image/png", string room = "general")
    {
        var url = $"{_host.Url}/rooms/{room}/uploads?token={token}" +
                  $"&filename={Uri.EscapeDataString(filename)}&content_type={Uri.EscapeDataString(contentType)}";
        return _http.PostAsync(url, new ByteArrayContent(bytes));
    }

    private static readonly byte[] PngBytes = [0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4];

    [Fact]
    public async Task MemberUploadsAndTheBlobServesSessionlessWithVerbatimType()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");

        var response = await UploadAsync(session, PngBytes);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var json = await response.Content.ReadFromJsonAsync<JsonElement>();
        var shareId = json.GetProperty("shareId").GetString()!;
        Assert.Matches("^[0-9A-HJ-NP-TV-Z]{8}$", shareId); // Crockford base32, no I/L/O/U
        Assert.Equal("/u/" + shareId + "/shot%20one.png", json.GetProperty("path").GetString());

        var row = _uploads.FindByShareId(shareId);
        Assert.NotNull(row);
        Assert.Equal("shot one.png", row!.Name); // verbatim
        Assert.Equal("image/png", row.ContentType); // never sniffed
        Assert.Equal(PngBytes.Length, row.SizeBytes);
        Assert.True(Path.IsPathFullyQualified(row.FilePath)); // absolute at insert
        Assert.StartsWith(_uploadsDir, row.FilePath);
        Assert.Equal(await File.ReadAllBytesAsync(row.FilePath), PngBytes); // byte-identical round trip

        // Sessionless GET: the unguessable share id IS the key; the tail is
        // opaque to the server (any tail serves the same bytes).
        var served = await _http.GetAsync($"{_host.Url}/u/{shareId}/shot%20one.png");
        Assert.Equal(HttpStatusCode.OK, served.StatusCode);
        Assert.Equal("image/png", served.Content.Headers.ContentType!.MediaType);
        Assert.Equal(PngBytes, await served.Content.ReadAsByteArrayAsync());

        var anyTail = await _http.GetAsync($"{_host.Url}/u/{shareId}/whatever.bin");
        Assert.Equal(PngBytes, await anyTail.Content.ReadAsByteArrayAsync());

        // Range processing (206) drives large-media replay.
        var range = new HttpRequestMessage(HttpMethod.Get, $"{_host.Url}/u/{shareId}/shot%20one.png");
        range.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 3);
        var partial = await _http.SendAsync(range);
        Assert.Equal(HttpStatusCode.PartialContent, partial.StatusCode);
        Assert.Equal(PngBytes[..4], await partial.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task UploadRequiresASessionAndStandingMembership()
    {
        await _host.StartAsync();
        var member = await MemberSessionAsync("rene", "general");
        var outsider = await MemberSessionAsync("mallory", "gaming");

        var noToken = await _http.PostAsync(
            $"{_host.Url}/rooms/general/uploads?filename=a.png&content_type=image/png",
            new ByteArrayContent(PngBytes));
        Assert.Equal(HttpStatusCode.Forbidden, noToken.StatusCode);

        var notMember = await UploadAsync(outsider, PngBytes, room: "general");
        Assert.Equal(HttpStatusCode.Forbidden, notMember.StatusCode);

        var ok = await UploadAsync(member, PngBytes);
        Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
    }

    [Fact]
    public async Task FilenamesAreSanitizedToSafeBasenames()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");

        // Path traversal is stripped to the basename — the row is verbatim
        // RELATIVE to the store, the file never leaves the root.
        var traversal = await UploadAsync(session, PngBytes, filename: "..%2F..%2Fetc%2Fpasswd");
        Assert.Equal(HttpStatusCode.Created, traversal.StatusCode);
        var name = (await traversal.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("name").GetString();
        Assert.Equal("passwd", name);

        // Empty filename is a 400 (the client always sends one).
        var empty = await UploadAsync(session, PngBytes, filename: "");
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
    }

    [Fact]
    public async Task OversizeUploadsAre413WithoutBufferingTheExcess()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var over = new byte[(1 << 20) + 1]; // one byte past the cap

        var response = await UploadAsync(session, over);
        Assert.Equal((HttpStatusCode)413, response.StatusCode);
        // The rejection must not leave debris behind.
        Assert.Empty(Directory.GetFiles(_uploadsDir));
    }

    [Fact]
    public async Task DeleteIsUploaderOrAccountAdminOnly()
    {
        await _host.StartAsync();
        var uploader = await MemberSessionAsync("rene", "general");
        var other = await MemberSessionAsync("kim", "general");

        var created = await UploadAsync(uploader, PngBytes);
        var shareId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;

        // A non-admin other member is refused.
        var forbidden = await _http.DeleteAsync($"{_host.Url}/uploads/{shareId}?token={other}");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);

        // Unknown share 404s.
        var unknown = await _http.DeleteAsync($"{_host.Url}/uploads/AAAAAAAA?token={other}");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);

        // The uploader deletes; the bytes go with the row.
        var ok = await _http.DeleteAsync($"{_host.Url}/uploads/{shareId}?token={uploader}");
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Null(_uploads.FindByShareId(shareId));
        Assert.Equal(HttpStatusCode.NotFound,
            (await _http.GetAsync($"{_host.Url}/u/{shareId}/x.png")).StatusCode);
        Assert.Empty(Directory.GetFiles(_uploadsDir));

        // No token → 403, never a crash.
        var noToken = await _http.DeleteAsync($"{_host.Url}/uploads/{shareId}");
        Assert.Equal(HttpStatusCode.Forbidden, noToken.StatusCode);
    }

    [Fact]
    public async Task SweepExpiredRemovesRowsAndBytes()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var created = await UploadAsync(session, PngBytes);
        var shareId = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("shareId").GetString()!;

        // The injected clock: the row must be a day old — sweep from two
        // days out.
        _uploads.SweepExpired(retentionDays: 1, DateTimeOffset.UtcNow.AddDays(2));

        Assert.Null(_uploads.FindByShareId(shareId));
        Assert.Empty(Directory.GetFiles(_uploadsDir));
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        try { Directory.Delete(_uploadsDir, recursive: true); } catch { /* best effort */ }
        try { File.Delete(_dbPath); } catch (IOException) { }
    }
}
