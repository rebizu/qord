using Qord.Sfu.Auth;
using Qord.Sfu.Rooms;
using Qord.Sfu.Storage;

namespace Qord.Sfu;

/// <summary>
/// The SFU server assembly. Program.cs composes SfuApp with a token store and
/// runs it; tests compose the same parts against a loopback port.
/// </summary>
public static class SfuApp
{
    /// <summary>Builds the Kestrel app: WebSocket upgrade at /ws, session per
    /// connection. Static-file serving of the web client is attached by the
    /// host program when a web dist directory is configured.</summary>
    public static WebApplication Build(
        WebApplicationBuilder builder,
        ITokenStore tokens,
        IChatStore chat,
        RoomRegistry rooms,
        Action<WebApplication>? configure = null)
    {
        var app = builder.Build();

        // Keeps room events flowing as server→client lines (JOINED/LEFT).
        _ = new Sessions.RoomBroadcaster(rooms);

        app.UseWebSockets();

        configure?.Invoke(app);

        app.Map("/ws", async (HttpContext context) =>
        {
            if (!context.WebSockets.IsWebSocketRequest)
            {
                context.Response.StatusCode = StatusCodes.Status400BadRequest;
                return;
            }

            using var socket = await context.WebSockets.AcceptWebSocketAsync();
            await using var session = new Sessions.WebSocketSession(socket, tokens, chat, rooms);
            await session.RunAsync(context.RequestAborted);
        });

        return app;
    }
}

/// <summary>Runnable host wrapper: binds a loopback port and exposes the
/// resolved URL. Used by the xUnit loopback suite; Program.cs composes the
/// same SfuApp for real deployments.</summary>
public sealed class SfuHost : IAsyncDisposable
{
    private readonly ITokenStore _tokens;
    private readonly IChatStore _chat;
    private WebApplication? _app;

    public string Url { get; private set; } = "";

    public RoomRegistry Rooms { get; } = new();

    public SfuHost(ITokenStore? tokens = null, IChatStore? chatStore = null)
    {
        _tokens = tokens ?? new InMemoryTokenStore();
        _chat = chatStore ?? new InMemoryChatStore();
    }

    public async Task<string> StartAsync(int port = 0, CancellationToken ct = default)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");

        _app = SfuApp.Build(builder, _tokens, _chat, Rooms);
        await _app.StartAsync(ct);

        Url = _app.Urls.First();
        return Url;
    }

    public string MintToken(string room) => _tokens.Mint(room);

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
        }
    }
}
