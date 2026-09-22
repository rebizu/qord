using System.Net;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using Qord.Sfu;
using Qord.Sfu.Recordings;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Recording HTTP surface (m4-vod-selfhost_20260922 phase 3):
// GET /recordings/{id}?token=ses_... serves the .qov bytes with range
// support, gated on the session being a member of the recording's room.
public class RecordingHttpTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-rechttp-{Guid.NewGuid():N}.db");
    private readonly string _recordingsDir = Path.Combine(Path.GetTempPath(), $"qord-rechttp-{Guid.NewGuid():N}");
    private readonly RecordingManager _recordings;
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public RecordingHttpTests()
    {
        Directory.CreateDirectory(_recordingsDir);
        _recordings = new RecordingManager(_dbPath, _recordingsDir, RecordingCaps.Defaults);
        _host = new SfuHost(dbPath: _dbPath, recordings: _recordings);
    }

    /// <summary>Claims a member into a room over a real WebSocket and returns
    /// the raw session token.</summary>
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

    /// <summary>Seeds a completed recording (header + one chunk + END) and
    /// returns its row.</summary>
    private RecordingRow SeedRecording(string room, long publisherUid)
    {
        var rec = _recordings.Start(room, sid: 9, publisherUid, new byte[24]);
        _recordings.Tap(room, 9, new byte[] { 0x01, 0x00, 0, 0, 0, 3, 0, 0, 0, 0, 1, 2, 3 });
        _recordings.Stop(room, 9);
        return _recordings.Find(rec.Id)!;
    }

    [Fact]
    public async Task RoomMemberFetchesRecordingBytes()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var row = SeedRecording("general", publisherUid: 1);

        var response = await _http.GetAsync($"{_host.Url}/recordings/{row.Id}?token={session}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(await File.ReadAllBytesAsync(row.FilePath), body);
    }

    [Fact]
    public async Task NonMemberSessionIsForbidden()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("outsider", "gaming");
        var row = SeedRecording("general", publisherUid: 1);

        var response = await _http.GetAsync($"{_host.Url}/recordings/{row.Id}?token={session}");
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task BadOrMissingTokenIsForbidden()
    {
        await _host.StartAsync();
        var row = SeedRecording("general", publisherUid: 1);

        var missing = await _http.GetAsync($"{_host.Url}/recordings/{row.Id}");
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
        var bogus = await _http.GetAsync($"{_host.Url}/recordings/{row.Id}?token=ses_nope");
        Assert.Equal(HttpStatusCode.Forbidden, bogus.StatusCode);
    }

    [Fact]
    public async Task UnknownRecordingIdIsNotFound()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");

        var response = await _http.GetAsync($"{_host.Url}/recordings/99999?token={session}");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task RangeRequestReturnsPartialContent()
    {
        await _host.StartAsync();
        var session = await MemberSessionAsync("rene", "general");
        var row = SeedRecording("general", publisherUid: 1);
        var file = await File.ReadAllBytesAsync(row.FilePath);

        var request = new HttpRequestMessage(HttpMethod.Get, $"{_host.Url}/recordings/{row.Id}?token={session}");
        request.Headers.Range = new System.Net.Http.Headers.RangeHeaderValue(0, 9);
        var partial = await _http.SendAsync(request);
        Assert.Equal(HttpStatusCode.PartialContent, partial.StatusCode);
        var body = await partial.Content.ReadAsByteArrayAsync();
        Assert.Equal(file[..10], body);
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
            Directory.Delete(_recordingsDir, recursive: true);
        }
        catch (IOException)
        {
        }
    }
}
