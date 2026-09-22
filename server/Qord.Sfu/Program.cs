using Qord.Sfu;
using Qord.Sfu.Auth;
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

var tokens = new SqliteTokenStore(dbPath);
var chat = new SqliteChatStore(dbPath);
var identity = new IdentityStores(dbPath);
var rooms = new RoomRegistry();

// Off-unless-valid binding: bad config logs a warning and leaves the
// provider off — the server starts regardless (oidc-signup_20260922).
var oidc = OidcOptions.FromConfiguration(builder.Configuration,
    warn: message => Console.WriteLine($"  oidc    : {message}"));

var app = SfuApp.Build(builder, tokens, chat, rooms, identity, oidc, configure: app =>
{
    // The web client dist is served when present (apps/web build output).
    var webDist = Environment.GetEnvironmentVariable("QORD_WEBDIST")
        ?? Path.Combine(AppContext.BaseDirectory, "webdist");
    if (Directory.Exists(webDist))
    {
        var files = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(
            Path.GetFullPath(webDist));
        app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
        app.UseStaticFiles(new StaticFileOptions { FileProvider = files });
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
    Console.WriteLine($"  database: {Path.GetFullPath(dbPath)}");
    Console.WriteLine($"  token   : {inviteToken} (room: {defaultRoom})");
    if (bootstrapToken is not null)
        Console.WriteLine($"  bootstrap: {bootstrapToken} (one-shot; first CLAIM becomes the owner)");
    if (oidc.Enabled)
        Console.WriteLine($"  oidc    : {oidc.Issuer} (sign in with {oidc.Label})");
});

app.Run();

public partial class Program;
