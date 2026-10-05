using Qord.Sfu.Auth;
using Qord.Sfu.Recordings;
using Qord.Sfu.Rooms;
using Qord.Sfu.Sessions;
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
    /// host program when a web dist directory is configured. The identity
    /// stores (users-invites_20260922) back CLAIM/AUTH/admin verbs; the /auth
    /// surface (oidc-signup_20260922) rides the same stores — methods
    /// discovery always, login + callback when the provider is enabled.</summary>
    public static WebApplication Build(
        WebApplicationBuilder builder,
        ITokenStore tokens,
        IChatStore chat,
        RoomRegistry rooms,
        IIdentityStores? identity = null,
        OidcOptions? oidc = null,
        RecordingManager? recordings = null,
        ClipManager? clips = null,
        UploadManager? uploads = null,
        PresenceRegistry? presence = null,
        IRoomAccessStore? roomAccess = null,
        IEditStore? edits = null,
        IReactionStore? reactions = null,
        IChannelStore? channels = null,
        IAuditStore? audit = null,
        FederationOptions? federation = null,
        ClusterRuntime? cluster = null,
        Action<WebApplication>? configure = null)
    {
        var app = builder.Build();

        // Wildcard CORS first, so token-bearing API responses carry it no
        // matter which endpoint answers (federation-client_20260928).
        app.UseFederationCors();

        // Keeps room events flowing as server→client lines (JOINED/LEFT).
        _ = new Sessions.RoomBroadcaster(rooms);

        // One watch-together registry per process (watch-together_20260924):
        // per-room in-memory sessions, shared by every connection.
        var watches = new Rooms.WatchRegistry();

        // Server-wide presence (presence-status_20261005): account-level,
        // per-node, in-memory — sessions register on AUTH and broadcast
        // transitions through it.
        presence ??= new PresenceRegistry(rooms);

        app.UseWebSockets();

        app.MapOidcAuth(oidc, identity!);
        app.MapBots(identity!);
        app.MapRecordings(recordings, identity!);
        app.MapClips(clips, recordings, identity!, rooms);
        app.MapUploads(uploads, identity!);
        if (edits is not null)
            app.MapEdits(identity!, edits);
        app.MapFederation(federation ?? new FederationOptions());

        configure?.Invoke(app);

        app.Map("/ws", async (HttpContext context) =>
        {
            if (!context.WebSockets.IsWebSocketRequest)
            {
                context.Response.StatusCode = StatusCodes.Status400BadRequest;
                return;
            }

            using var socket = await context.WebSockets.AcceptWebSocketAsync();
            await using var session = new Sessions.WebSocketSession(socket, tokens, chat, rooms, identity!, recordings, roomAccess, watches, reactions, channels, audit, cluster, presence);
            await session.RunAsync(context.RequestAborted);
        });

        return app;
    }
}

/// <summary>Runnable host wrapper: binds a loopback port and exposes the
/// resolved URL. Used by the xUnit loopback suite; Program.cs composes the
/// same SfuApp for real deployments. With a dbPath it composes the full
/// SQLite production stack; otherwise identity runs on a temp database.</summary>
public sealed class SfuHost : IAsyncDisposable
{
    static SfuHost()
    {
        // A suite run starts dozens of these hosts and every WebApplication
        // mounts a config reload watcher holding one inotify instance — the
        // 256-instance limit trips mid-run (VideoControl, late alphabet).
        // Polling watchers use no inotify; tests don't care about latency.
        Environment.SetEnvironmentVariable("DOTNET_USE_POLLING_FILE_WATCHER", "true");
    }

    private readonly ITokenStore _tokens;
    private readonly IChatStore _chat;
    private readonly string? _tempDbPath;
    private WebApplication? _app;

    public string Url { get; private set; } = "";

    public RoomRegistry Rooms { get; } = new();

    public IIdentityStores Identity { get; }

    public SfuHost(ITokenStore? tokens = null, IChatStore? chatStore = null, string? dbPath = null,
        OidcOptions? oidc = null, RecordingManager? recordings = null, ClipManager? clips = null,
        UploadManager? uploads = null, PresenceRegistry? presence = null,
        FederationOptions? federation = null, IDbConnectionFactory? db = null)
    {
        Presence = presence;
        Oidc = oidc;
        Recordings = recordings;
        Clips = clips;
        Uploads = uploads;
        Federation = federation ?? new FederationOptions();

        // One shared database (storage-providers_20260929): the schema
        // bootstraps once for the whole composition instead of per store.
        // Pass `db` (any provider factory) or a dbPath for temp SQLite.
        if (db is not null)
        {
            if (dbPath is not null)
                throw new ArgumentException("give either db or dbPath, not both", nameof(dbPath));
            var family = StorageFamilies.Compose(db);
            _tokens = tokens ?? family.Tokens;
            _chat = chatStore ?? family.Chat;
            Reactions = family.Reactions;
            Identity = family.Identity;
            RoomAccess = family.RoomAccess;
            Edits = family.Edits;
            Channels = family.Channels;
            Audit = family.Audit;
            Cluster = family.Cluster;
            return;
        }

        if (dbPath is null)
        {
            _tempDbPath = Path.Combine(Path.GetTempPath(), $"qord-host-{Guid.NewGuid():N}.db");
            dbPath = _tempDbPath;
        }
        var sqlite = new QordDb(dbPath);
        _tokens = tokens ?? new SqliteTokenStore(sqlite);
        _chat = chatStore ?? new SqliteChatStore(sqlite);
        Reactions = new SqliteReactionStore(sqlite);
        Identity = new IdentityStores(sqlite);
        RoomAccess = new SqliteRoomAccessStore(sqlite);
        Edits = new SqliteEditStore(sqlite);
        Channels = new SqliteChannelStore(sqlite);
        Audit = new SqliteAuditStore(sqlite);
    }

    public IUserStore Users => Identity.Users;
    public IInviteStore Invites => Identity.Invites;
    public IBotStore Bots => Identity.Bots;

    /// <summary>OIDC provider options this host was composed with (null = off).</summary>
    public OidcOptions? Oidc { get; }

    /// <summary>Recording manager this host was composed with (null = off).</summary>
    public RecordingManager? Recordings { get; }

    /// <summary>Clip manager this host was composed with (null = off).</summary>
    public ClipManager? Clips { get; }
    public UploadManager? Uploads { get; }
    public PresenceRegistry? Presence { get; }

    /// <summary>Public server identity this host advertises
    /// (federation-client_20260928).</summary>
    public FederationOptions Federation { get; }

    /// <summary>Per-channel permission store backing this host.</summary>
    public IRoomAccessStore RoomAccess { get; }

    /// <summary>Clip-editor EDL store backing this host
    /// (clip-editor_20260924).</summary>
    public IEditStore Edits { get; }

    /// <summary>Message-reaction store backing this host
    /// (reactions_20260929).</summary>
    public IReactionStore Reactions { get; }

    /// <summary>Channel registry store backing this host
    /// (channel-lifecycle_20260929).</summary>
    public IChannelStore Channels { get; }

    /// <summary>Audit trail store backing this host
    /// (moderation-completion_20260930).</summary>
    public IAuditStore Audit { get; }

    /// <summary>Cluster coordination store backing this host — null for the
    /// SQLite temp-database composition (clustering_20260930).</summary>
    public IClusterStore? Cluster { get; }

    /// <summary>Cluster runtime (ownership gate + heartbeat tick) — null =
    /// single-node. Settable so cluster-mode hosts (tests, Program.cs)
    /// compose it around the host's own RoomRegistry (clustering_20260930).</summary>
    public ClusterRuntime? ClusterRuntime { get; set; }

    /// <summary>Issues the one-shot owner bootstrap token (fresh databases).</summary>
    public string? EnsureBootstrapToken() => Identity.Bootstrap.EnsureBootstrapToken();

    public async Task<string> StartAsync(int port = 0, CancellationToken ct = default)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls($"http://127.0.0.1:{port}");

        _app = SfuApp.Build(builder, _tokens, _chat, Rooms, Identity, Oidc, Recordings, Clips, Uploads,
            roomAccess: RoomAccess, edits: Edits, reactions: Reactions, channels: Channels,
            audit: Audit, federation: Federation, cluster: ClusterRuntime, presence: Presence);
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
        // Release this host's pooled SQLite connections before the temp-db
        // delete: a long suite run accumulates dozens of hosts and the
        // pooled fds trip the process file-descriptor limit.
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        if (_tempDbPath is not null)
        {
            try
            {
                File.Delete(_tempDbPath);
            }
            catch (IOException)
            {
            }
        }
    }
}
