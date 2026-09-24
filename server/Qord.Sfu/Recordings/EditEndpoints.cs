using System.Text.Json;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>The edit HTTP surface (clip-editor_20260924): CRUD for saved
/// clip-editor timelines. Edits are pure JSON metadata — the server checks
/// the body parses and fits the cap, then stores it verbatim (envelope-only:
/// it never interprets media semantics inside the EDL). Session token gated:
/// room membership for create/list/read, the owning user or an account admin
/// for save/delete. Failures are 4xx — never a crash.</summary>
public static class EditEndpoints
{
    /// <summary>EDL bodies above this are refused without buffering the rest
    /// (the editor keeps timelines small — segment records, never media).</summary>
    public const long MaxEdlBytes = 64 * 1024;

    public static void MapEdits(this WebApplication app, IdentityStores identity, SqliteEditStore edits)
    {
        var userFor = (string? token) =>
        {
            var userId = identity.Sessions.Resolve(token ?? "");
            return userId is null ? null : identity.Users.Find(userId.Value);
        };

        // Create: a room member saves a new timeline; the body must be JSON
        // under the cap.
        app.MapPost("/edits", async Task<IResult> (HttpContext context, string? token, string? room, string? title) =>
        {
            if (room is null)
                return Results.BadRequest();
            var user = userFor(token);
            if (user is null || !identity.Users.IsMember(user.Id, room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var body = await ReadBodyAsync(context.Request.Body);
            if (body is null || !IsValidJson(body))
                return Results.BadRequest();
            var row = edits.Create(room, user.Id, string.IsNullOrWhiteSpace(title) ? "untitled edit" : title, body);
            return Results.Json(new { id = row.Id, room = row.Room, title = row.Title },
                statusCode: StatusCodes.Status201Created);
        });

        // Listing: member-visible titles + owner labels (no EDL bodies).
        app.MapGet("/edits", (string? token, string? room) =>
        {
            var user = userFor(token);
            if (user is null || room is null || !identity.Users.IsMember(user.Id, room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            return Results.Json(edits.List(room).Select(row => new
            {
                id = row.Id,
                title = row.Title,
                owner = OwnerLabel(identity, row.UserId),
                updatedMs = row.UpdatedMs,
            }));
        });

        // Full row: members of the edit's room (media ids inside are useless
        // without the same room access the recordings/clips endpoints gate).
        app.MapGet("/edits/{id:long}", (long id, string? token) =>
        {
            var user = userFor(token);
            var row = edits.Find(id);
            if (user is null || row is null || !identity.Users.IsMember(user.Id, row.Room))
                return row is null ? Results.NotFound() : Results.StatusCode(StatusCodes.Status403Forbidden);
            return Results.Json(new
            {
                id = row.Id,
                room = row.Room,
                title = row.Title,
                owner = OwnerLabel(identity, row.UserId),
                edl = row.Edl,
                updatedMs = row.UpdatedMs,
            });
        });

        // Save: the owning user or an account admin.
        app.MapPut("/edits/{id:long}", async Task<IResult> (HttpContext context, long id, string? token) =>
        {
            var user = userFor(token);
            var row = edits.Find(id);
            if (row is null)
                return Results.NotFound();
            if (user is null || (user.Id != row.UserId && !UserRoles.IsAdmin(user.Role)))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var body = await ReadBodyAsync(context.Request.Body);
            if (body is null || !IsValidJson(body))
                return Results.BadRequest();
            return edits.Update(id, body) ? Results.Ok() : Results.NotFound();
        });

        // Delete: the owning user or an account admin; unknown 404.
        app.MapDelete("/edits/{id:long}", (long id, string? token) =>
        {
            var user = userFor(token);
            var row = edits.Find(id);
            if (row is null)
                return Results.NotFound();
            if (user is null || (user.Id != row.UserId && !UserRoles.IsAdmin(user.Role)))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            return edits.Delete(id) ? Results.Ok() : Results.NotFound();
        });
        // Editor page shell (clip-editor_20260924): same HTML for every
        // edit; data arrives via the gated /edits API from the page's JS.
        // An unknown edit id 404s so a deleted edit kills its link.
        app.MapGet("/edit/{id:long}", (long id) =>
        {
            if (edits.Find(id) is null)
                return Results.NotFound();
            var webDist = Environment.GetEnvironmentVariable("QORD_WEBDIST")
                ?? Path.Combine(AppContext.BaseDirectory, "webdist");
            var page = Path.Combine(webDist, "editor.html");
            return File.Exists(page)
                ? Results.File(page, "text/html")
                : Results.NotFound();
        });
    }

    /// <summary>Reads at most one byte past the cap; oversize bodies never
    /// buffer (clips endpoint precedent).</summary>
    private static async Task<string?> ReadBodyAsync(Stream body)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[8 * 1024];
        long total = 0;
        int read;
        while ((read = await body.ReadAsync(chunk)) > 0)
        {
            total += read;
            if (total > MaxEdlBytes)
                return null;
            await buffer.WriteAsync(chunk.AsMemory(0, read));
        }
        return System.Text.Encoding.UTF8.GetString(buffer.ToArray());
    }

    private static bool IsValidJson(string text)
    {
        try
        {
            using var _ = JsonDocument.Parse(text);
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static string OwnerLabel(IdentityStores identity, long userId)
    {
        var user = identity.Users.Find(userId);
        return user is null ? "unknown" : $"{user.Name}#{user.Discriminator}";
    }
}
