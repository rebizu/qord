using Qord.Sfu;
using Qord.Sfu.Auth;
using Qord.Sfu.Rooms;

// Qord.Sfu entrypoint: tokens-only auth, WebSocket control + media at /ws.
// The SQLite-backed token store replaces InMemoryTokenStore behind the same
// ITokenStore interface; a demo invite token is printed for local runs.

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls(
    Environment.GetEnvironmentVariable("QORD_URLS") ?? "http://127.0.0.1:8080");

var tokens = new InMemoryTokenStore();
var rooms = new RoomRegistry();

var app = SfuApp.Build(builder, tokens, rooms, configure: app =>
{
    // The web client dist is served when present (apps/web build output).
    var webDist = Path.Combine(AppContext.BaseDirectory, "webdist");
    if (Directory.Exists(webDist))
    {
        app.UseDefaultFiles();
        app.UseStaticFiles(webDist);
    }
});

var demoToken = tokens.Mint("general");
app.Lifetime.ApplicationStarted.Register(() =>
{
    Console.WriteLine("qord SFU listening");
    Console.WriteLine($"  ws url : {string.Join(", ", app.Urls)}ws");
    Console.WriteLine($"  token  : {demoToken} (room: general)");
});

app.Run();

public partial class Program;
