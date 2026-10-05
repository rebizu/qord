using Microsoft.AspNetCore.Http;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Recordings;

/// <summary>Upload HTTP surface (chat-uploads_20261005): member-gated POST
/// under /rooms/{room}/uploads, sessionless range-served GET /u/{share}/{*}
/// (the unguessable share id IS the key — /clips/{share}/bytes precedent),
/// uploader-or-account-admin DELETE. No WebSocket verbs change: sharing is a
/// MSG whose text carries /u/{share}/{name} (inline-clips precedent).</summary>
public static class UploadEndpoints
{
    public static void MapUploads(this WebApplication app, UploadManager? uploads, IIdentityStores identity)
    {
        if (uploads is null)
            return;

        app.MapPost("/rooms/{room}/uploads", async Task<IResult> (HttpContext context, string room) =>
        {
            var userId = identity.Sessions.Resolve(context.Request.Query["token"].ToString());
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            // Standing membership only — uploads ride the invite model like
            // every other room-scoped surface (VOD endpoint precedent).
            if (!identity.Users.IsMember(userId.Value, room))
                return Results.StatusCode(StatusCodes.Status403Forbidden);

            // %2F stays encoded in ASP.NET query values — decode explicitly
            // (the verbs' Uri.UnescapeDataString semantics) before sanitize.
            var filename = Uri.UnescapeDataString(context.Request.Query["filename"].ToString());
            if (filename.Length == 0)
                return Results.BadRequest();
            var contentType = Uri.UnescapeDataString(context.Request.Query["content_type"].ToString());

            // Read at most one byte past the cap: oversize uploads are
            // rejected without ever buffering the excess (clip precedent).
            var maxBytes = uploads.MaxBytes;
            await using var body = new MemoryStream();
            var chunk = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = await context.Request.Body.ReadAsync(chunk)) > 0)
            {
                total += read;
                if (total > maxBytes)
                    return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
                await body.WriteAsync(chunk.AsMemory(0, read));
            }

            var row = uploads.Save(room, userId.Value, body.ToArray(), filename, contentType);
            return Results.Json(new
            {
                shareId = row.ShareId,
                name = row.Name,
                size = row.SizeBytes,
                path = $"/u/{row.ShareId}/{Uri.EscapeDataString(row.Name)}",
            }, statusCode: StatusCodes.Status201Created);
        });

        // The path tail is opaque to the server — any tail serves the same
        // bytes; clients use the stored filename so image extensions drive
        // client-side rendering. Unknown share or missing file → 404.
        app.MapGet("/u/{shareId}/{*tail}", (string shareId) =>
        {
            var row = uploads.FindByShareId(shareId);
            if (row is null || !File.Exists(row.FilePath))
                return Results.NotFound();
            return Results.File(row.FilePath, row.ContentType, enableRangeProcessing: true);
        });

        // Delete: the uploader, or admin/owner roles (account-level — there
        // is no per-room admin). Messages keep their dead links (honest).
        app.MapDelete("/uploads/{shareId}", (string shareId, string? token) =>
        {
            var userId = identity.Sessions.Resolve(token ?? "");
            if (userId is null)
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            var row = uploads.FindByShareId(shareId);
            if (row is null)
                return Results.NotFound();
            var user = identity.Users.Find(userId.Value);
            if (row.Uploader != userId.Value && user is not null && !UserRoles.IsAdmin(user.Role))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            uploads.Delete(shareId);
            return Results.Ok();
        });
    }
}
