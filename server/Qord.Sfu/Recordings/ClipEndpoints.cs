using Qord.Sfu.Protocol;
using Qord.Sfu.Rooms;
using Qord.Sfu.Sessions;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>The clip HTTP surface (vod-completion_20260923). Upload/list/
/// delete are session-authenticated like the recordings surface; serving
/// clip bytes is keyed by the public share id alone — the link is the key.
/// Bytes move through untouched (envelope-only); duration is self-reported
/// by the cutting client because the server never opens the blob.
/// Handshake failures are 4xx — never a crash.</summary>
public static class ClipEndpoints
{
    public static void MapClips(this WebApplication app, ClipManager? clips,
        RecordingManager? recordings, IIdentityStores identity, RoomRegistry rooms)
    {
        if (clips is null)
            return;

        // Upload: any member of the recording's room may cut + upload a clip
        // of it (listing is member-visible; admins keep delete control).
        app.MapPost("/recordings/{recId:long}/clips", async Task<IResult> (HttpContext context, long recId) =>
        {
            var userId = identity.Sessions.Resolve(context.Request.Query["token"].ToString());
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var rec = recordings?.Find(recId);
            if (rec is null)
                return Results.NotFound();
            if (!identity.Users.IsMember(userId.Value, rec.Room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            if (!long.TryParse(context.Request.Query["duration_ms"], out var durationMs) || durationMs < 0)
                return Results.BadRequest();

            // Read at most one byte past the cap: oversize uploads are
            // rejected without ever buffering the excess.
            await using var body = new MemoryStream();
            var chunk = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = await context.Request.Body.ReadAsync(chunk)) > 0)
            {
                total += read;
                if (total > clips.Caps.MaxBytes)
                    return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
                await body.WriteAsync(chunk.AsMemory(0, read));
            }

            ClipRow row;
            try
            {
                row = clips.Mint(rec.Room, recId, userId.Value, durationMs, body.ToArray());
            }
            catch (InvalidOperationException)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }

            await RoomRelay.BroadcastAsync(rooms, rec.Room, SfuLines.Clip(row.Id, recId, "minted"));
            return Results.Json(new { id = row.Id, shareId = row.ShareId }, statusCode: StatusCodes.Status201Created);
        });

        // Listing: member-gated, mirrors the recordings listing surface.
        app.MapGet("/recordings/{recId:long}/clips", (long recId, string? token) =>
        {
            var userId = identity.Sessions.Resolve(token ?? "");
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var rec = recordings?.Find(recId);
            if (rec is null)
                return Results.NotFound();
            if (!identity.Users.IsMember(userId.Value, rec.Room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            return Results.Json(clips.ListByRecording(recId).Select(row => new
            {
                id = row.Id,
                // JSON context: the raw name#discrim is safe (no wire-line
                // escaping like PublisherLabel's %23).
                uploader = row.UploaderName is null ? null : $"{row.UploaderName}#{row.UploaderDiscrim}",
                shareId = row.ShareId,
                sizeBytes = row.SizeBytes,
                durationMs = row.DurationMs,
                createdMs = row.CreatedMs,
            }));
        });

        // Serving: the share id is the key — no session, range-supported so
        // the player page can seek like the recordings replay decoder.
        app.MapGet("/clips/{shareId}/bytes", (string shareId) =>
        {
            var row = clips.FindByShareId(shareId);
            if (row is null || !File.Exists(row.FilePath))
                return Results.NotFound();
            return Results.File(row.FilePath, "application/octet-stream", enableRangeProcessing: true);
        });

        // Public metadata for the share page: room/date/size/duration only —
        // deliberately no uploader identity (links travel outside).
        app.MapGet("/clips/{shareId}/meta", (string shareId) =>
        {
            var row = clips.FindByShareId(shareId);
            if (row is null)
                return Results.NotFound();
            return Results.Json(new
            {
                room = row.Room,
                createdAt = row.CreatedMs,
                durationMs = row.DurationMs,
                sizeBytes = row.SizeBytes,
            });
        });

        // Delete: the uploader, or admin/owner roles (UserRoles is
        // account-level — there is no per-room admin).
        app.MapDelete("/clips/{clipId:long}", async Task<IResult> (long clipId, string? token) =>
        {
            var userId = identity.Sessions.Resolve(token ?? "");
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var row = clips.Find(clipId);
            if (row is null)
                return Results.NotFound();
            var user = identity.Users.Find(userId.Value);
            if (row.Uploader != userId.Value && user is not null && !UserRoles.IsAdmin(user.Role))
                return Results.StatusCode(StatusCodes.Status403Forbidden);

            clips.Delete(clipId);
            await RoomRelay.BroadcastAsync(rooms, row.Room, SfuLines.Clip(clipId, row.RecordingId, "deleted"));
            return Results.Ok();
        });

        // Public share page: same HTML for every clip; an unknown share id
        // 404s so a deleted clip kills its link.
        app.MapGet("/c/{shareId}", (string shareId) =>
        {
            if (clips.FindByShareId(shareId) is null)
                return Results.NotFound();
            var webDist = Environment.GetEnvironmentVariable("QORD_WEBDIST")
                ?? Path.Combine(AppContext.BaseDirectory, "webdist");
            var page = Path.Combine(webDist, "clips", "player.html");
            return File.Exists(page)
                ? Results.File(page, "text/html")
                : Results.NotFound();
        });
    }
}
