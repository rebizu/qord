using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>The recordings HTTP surface (m4-vod-selfhost_20260922):
/// GET /recordings/{id}?token=ses_... serves the .qov bytes with range
/// processing (206 slices drive the client's scrubbing decoder). Auth is
/// the same session store the WS verbs use: the token must resolve to a
/// member of the recording's room. Handshake failures are 403/404 text —
/// never a crash.</summary>
public static class RecordingEndpoints
{
    public const string Path = "/recordings/{id:long}";

    public static void MapRecordings(this WebApplication app, RecordingManager? recordings, IIdentityStores identity)
    {
        if (recordings is null)
            return;

        // GET + HEAD: the replay data source sizes the file with HEAD.
        app.MapMethods(Path, new[] { "GET", "HEAD" }, (long id, string? token) =>
        {
            var userId = identity.Sessions.Resolve(token ?? "");
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);

            var row = recordings.Find(id);
            if (row is null)
                return Results.NotFound();

            if (!identity.Users.IsMember(userId.Value, row.Room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            if (!File.Exists(row.FilePath))
                return Results.NotFound();

            // enableRangeProcessing: ASP.NET Core answers Range requests with
            // 206 + Content-Range slices, which is exactly what the replay
            // decoder's StreamDataSource seeks with.
            return Results.File(row.FilePath, "application/octet-stream", enableRangeProcessing: true);
        });
    }
}
