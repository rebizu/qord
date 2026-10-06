using Qord.Sfu;
using Qord.Sfu.Auth;
using Qord.Sfu.Recordings;
using Qord.Sfu.Rooms;
using Qord.Sfu.Storage;

// Qord.Sfu entrypoint: tokens-only auth, WebSocket control + media at /ws.
// Tokens and chat persist in SQLite via Dapper; the invite token for the
// default room is printed at startup (created once, stable across restarts).
// OIDC sign-in is opt-in via Auth:Oidc (off unless fully configured).

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls(
    Environment.GetEnvironmentVariable("QORD_URLS") ?? "http://127.0.0.1:8080");

var dbPath = Environment.GetEnvironmentVariable("QORD_DB") ?? "qord.db";
var defaultRoom = "general";

// One shared database composed once (storage-providers_20260929): the
// schema bootstraps here and every store joins it. QORD_DB_PROVIDER picks
// the family — sqlite (default: QORD_DB is a file path) or postgres
// (QORD_DB is an Npgsql connection string) or mysql (QORD_DB is a
// MySqlConnector connection string). Unknown providers exit rather than
// silently creating a rogue SQLite file.
var dbProvider = (Environment.GetEnvironmentVariable("QORD_DB_PROVIDER") ?? "sqlite").Trim().ToLowerInvariant();
var db = dbProvider switch
{
    "sqlite" => (IDbConnectionFactory)new QordDb(dbPath),
    "postgres" => new PgDb(dbPath),
    "mysql" => new MyDb(dbPath),
    _ => UnknownProvider(dbProvider),
};

// Cluster mode (clustering_20260930): QORD_NODE_ID turns it on and it
// requires a server provider — sqlite + node id is a startup ERR, never a
// silently half-clustered node. No node id = single-node, byte-for-byte
// today's behavior.
var cluster = ClusterConfig.Resolve(dbProvider,
    Environment.GetEnvironmentVariable("QORD_NODE_ID"),
    Environment.GetEnvironmentVariable("QORD_PUBLIC_URL"),
    Environment.GetEnvironmentVariable("QORD_URLS"), out var clusterError);
if (clusterError is not null)
{
    Console.WriteLine($"  cluster : {clusterError}");
    Environment.Exit(1);
}

// One-way first-boot import (storage-providers_20260929 Phase 5): point
// QORD_IMPORT_DB at the old SQLite qord.db when switching providers. The
// import refuses a non-empty target and never touches the source file.
// EMPTY counts as unset — compose defaults `${VAR:-}` set the variable to
// "", which crashed every stock `docker compose up` at boot (caught by
// the release-cut v0.8.0 container boot check).
var importFrom = Environment.GetEnvironmentVariable("QORD_IMPORT_DB");
if (!string.IsNullOrWhiteSpace(importFrom))
{
    var imported = SqliteImporter.Import(db, importFrom);
    Console.WriteLine($"  imported : {imported} row(s) from {Path.GetFullPath(importFrom)}");
}

[System.Diagnostics.CodeAnalysis.DoesNotReturn]
static IDbConnectionFactory UnknownProvider(string provider)
{
    Console.WriteLine($"  database: unknown QORD_DB_PROVIDER '{provider}' (sqlite|postgres|mysql)");
    Environment.Exit(1);
    throw new InvalidOperationException(); // unreachable
}
// The store family follows the provider (storage-providers_20260929):
// composing by hand here is how the SQLite family ended up wired to a
// Postgres factory in the Phase 5 live boot — the third time this exact
// composition trap has fired (perms-track lesson, twice before).
var storage = StorageFamilies.Compose(db);
var tokens = storage.Tokens;
var chat = storage.Chat;
var identity = storage.Identity;
var roomAccess = storage.RoomAccess;
var edits = storage.Edits;
var reactions = storage.Reactions;
var rooms = new RoomRegistry();

// Recordings (m4-vod-selfhost_20260922): bytes under QORD_RECORDINGS,
// metadata in the shared db, caps from the Recording config section.
var recordingsDir = Environment.GetEnvironmentVariable("QORD_RECORDINGS") ?? "recordings";
var recordingRetentionDays = builder.Configuration.GetValue("Recording:RetentionDays", 0);
var recordings = new RecordingManager(storage.Recordings, recordingsDir, new RecordingCaps(
    MaxConcurrent: builder.Configuration.GetValue("Recording:MaxConcurrent", 2),
    MaxFileBytes: builder.Configuration.GetValue("Recording:MaxFileBytes", 1L << 30)));

// Self-heal rows orphaned by a hard kill: at startup no recording is live,
// so anything still in state 'recording' gets finalized (END + real size).
try
{
    var healed = recordings.RecoverOrphans();
    if (healed > 0)
        Console.WriteLine($"  recordings: self-healed {healed} orphaned recording(s) from an unclean shutdown");
}
catch (Exception e)
{
    Console.WriteLine($"  recordings: orphan recovery failed: {e.Message}");
}

// Clips (vod-completion_20260923): opaque client-cut blobs under
// QORD_CLIPS, share ids in the shared db, caps from the Clip config section.
var clipsDir = Environment.GetEnvironmentVariable("QORD_CLIPS") ?? "clips";
var clipRetentionDays = builder.Configuration.GetValue("Clip:RetentionDays", 0);
var uploadRetentionDays = builder.Configuration.GetValue("Upload:RetentionDays", 0);
var clips = new ClipManager(storage.Clips, clipsDir, new ClipCaps(
    MaxBytes: builder.Configuration.GetValue("Clip:MaxBytes", 64L << 20)));

// Chat uploads (chat-uploads_20261005): opaque client-declared blobs under
// QORD_UPLOADS — absolute paths at insert, caps from the Upload section.
var uploadsDir = Environment.GetEnvironmentVariable("QORD_UPLOADS") ?? "uploads";
var uploads = new UploadManager(storage.Uploads, uploadsDir,
    builder.Configuration.GetValue("Upload:MaxBytes", 25L << 20));

// Retention sweep on an hourly cadence (0 days = keep forever, no timer).
if (recordingRetentionDays > 0 || clipRetentionDays > 0 || uploadRetentionDays > 0)
{
    var sweeper = new PeriodicTimer(TimeSpan.FromHours(1));
    _ = Task.Run(async () =>
    {
        while (true)
        {
            try
            {
                recordings.SweepExpired(recordingRetentionDays, DateTimeOffset.UtcNow);
                clips.SweepExpired(clipRetentionDays, DateTimeOffset.UtcNow);
                if (uploadRetentionDays > 0)
                    uploads.SweepExpired(uploadRetentionDays, DateTimeOffset.UtcNow);
            }
            catch (Exception e)
            {
                // A sweep failure must not kill the timer task silently.
                Console.WriteLine($"  recordings: retention sweep failed: {e.Message}");
            }
            await sweeper.WaitForNextTickAsync();
        }
    });
}

// Cluster runtime (clustering_20260930): ownership gate for the session
// loop + the heartbeat cadence (node row, live rooms, stale sweep). The
// timer lives HERE, never in tests (retention-sweep precedent).
ClusterRuntime? clusterRuntime = null;
if (cluster is not null && storage.Cluster is not null)
{
    clusterRuntime = new ClusterRuntime(cluster, storage.Cluster, rooms);
    var heartbeatTimer = new PeriodicTimer(TimeSpan.FromMilliseconds(clusterRuntime.HeartbeatMs));
    _ = Task.Run(async () =>
    {
        while (await heartbeatTimer.WaitForNextTickAsync())
        {
            try
            {
                clusterRuntime.HeartbeatTick();
            }
            catch (Exception e)
            {
                // A heartbeat failure (db blip) must not kill the timer
                // task — the next tick retries; claims expire honestly.
                Console.WriteLine($"  cluster : heartbeat tick failed: {e.Message}");
            }
        }
    });
}

// Registry sync (clustering_20260930): every node polls the shared outbox
// ~1/s and replays unseen channel/category mutations as local broadcasts +
// live-room effects. Like the heartbeat, the timer lives HERE, never in
// tests. The cursor starts at the outbox head — registry tables are shared,
// so a booting node is already consistent.
RegistrySync? registrySync = null;
if (cluster is not null && storage.Cluster is not null)
{
    registrySync = new RegistrySync(cluster.NodeId, storage.Channels, rooms, storage.Cluster);
    var syncTimer = new PeriodicTimer(TimeSpan.FromSeconds(1));
    _ = Task.Run(async () =>
    {
        while (await syncTimer.WaitForNextTickAsync())
        {
            try
            {
                await registrySync.PollOnce();
            }
            catch (Exception e)
            {
                // A poll failure (db blip) must not kill the timer task —
                // events already past the cursor are not replayed
                // (at-most-once; the shared registry rows stay truthful).
                Console.WriteLine($"  cluster : registry poll failed: {e.Message}");
            }
        }
    });
}

// Off-unless-valid binding: bad config logs a warning and leaves the
// provider off — the server starts regardless (oidc-signup_20260922).
var oidc = OidcOptions.FromConfiguration(builder.Configuration,
    warn: message => Console.WriteLine($"  oidc    : {message}"));

// Public server identity for the federation manifest (Server:Name etc.).
var federation = FederationOptions.FromConfiguration(builder.Configuration);

var app = SfuApp.Build(builder, tokens, chat, rooms, identity, oidc, recordings, clips, uploads,
    roomAccess: roomAccess, edits: edits, reactions: reactions, channels: storage.Channels,
    audit: storage.Audit, federation: federation, cluster: clusterRuntime, configure: app =>
{
    // The web client dist is served when present (apps/web build output).
    var webDist = Environment.GetEnvironmentVariable("QORD_WEBDIST")
        ?? Path.Combine(AppContext.BaseDirectory, "webdist");
    if (Directory.Exists(webDist))
    {
        var files = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(
            Path.GetFullPath(webDist));
        // The welcome pages ship the docs as markdown (tools/landing/dist-copy.mjs
        // -> webdist/docs). The default content-type provider doesn't know .md,
        // which would 404 them; serve as plain text so browsers render inline.
        var contentTypes = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
        contentTypes.Mappings[".md"] = "text/plain; charset=utf-8";
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
        app.UseStaticFiles(new StaticFileOptions { FileProvider = files, ContentTypeProvider = contentTypes });
    }
});

var inviteToken = tokens.GetOrCreateRoomToken(defaultRoom);
// One-shot owner bootstrap (users-invites_20260922): printed only when this
// database has never issued one; the first CLAIM with it becomes the owner.
var bootstrapToken = identity.Bootstrap.EnsureBootstrapToken();

app.Lifetime.ApplicationStarted.Register(() =>
{
    Console.WriteLine("qord SFU listening");
    Console.WriteLine($"  ws url  : {string.Join(", ", app.Urls)}ws");
    Console.WriteLine($"  database: {DescribeDatabase(dbProvider, dbPath)}");
    if (cluster is not null)
        Console.WriteLine($"  cluster : node {cluster.NodeId}, clients reach me at {cluster.PublicUrl}");
    Console.WriteLine($"  token (room invite): {inviteToken} (room: {defaultRoom})");
    if (bootstrapToken is not null)
    {
        // Fresh-install setup (fresh-install-setup_20261001): both tokens
        // carry plain labels so a log reader can tell them apart, and the
        // login screen's claim card walks the hoster through this one.
        Console.WriteLine($"  bootstrap (claim the owner account, one-shot): {bootstrapToken}");
        // Empty counts as unset — compose defaults `${VAR:-}` set "".
        var publicUrl = Environment.GetEnvironmentVariable("QORD_PUBLIC_URL");
        if (!string.IsNullOrWhiteSpace(publicUrl))
            Console.WriteLine($"  setup   : open {publicUrl.TrimEnd('/')}");
    }
    if (oidc.Enabled)
        Console.WriteLine($"  oidc    : {oidc.Issuer} (sign in with {oidc.Label})");
    Console.WriteLine($"  recordings: {Path.GetFullPath(recordingsDir)}");
    Console.WriteLine($"  clips    : {Path.GetFullPath(clipsDir)}");
});

app.Run();

/// <summary>The startup line's database descriptor: full path for SQLite,
/// a credential-masked host/database for Postgres.</summary>
static string DescribeDatabase(string provider, string dbPath) => provider switch
{
    "sqlite" => Path.GetFullPath(dbPath),
    "postgres" => DescribePostgres(dbPath),
    "mysql" => DescribeMySql(dbPath),
    _ => provider,
};

static string DescribePostgres(string connectionString)
{
    try
    {
        var b = new Npgsql.NpgsqlConnectionStringBuilder(connectionString);
        return $"postgres {b.Host}:{b.Port}/{b.Database}";
    }
    catch (ArgumentException)
    {
        return "postgres (connection string not printable)";
    }
}

static string DescribeMySql(string connectionString)
{
    try
    {
        var b = new MySqlConnector.MySqlConnectionStringBuilder(connectionString);
        return $"mysql {b.Server}:{b.Port}/{b.Database}";
    }
    catch (ArgumentException)
    {
        return "mysql (connection string not printable)";
    }
}

public partial class Program;
