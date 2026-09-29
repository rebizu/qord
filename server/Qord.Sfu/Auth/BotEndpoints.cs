using Qord.Sfu.Protocol;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Auth;

/// <summary>The bot admin HTTP surface (bot-api_20260924): mirror of the
/// BOT_* WS verbs for server-side tooling. Admin `token=` gated like the
/// recordings surface (session store, owner/admin role); the bot_ token
/// appears in the POST response only. Failures are 4xx — never a crash.</summary>
public static class BotEndpoints
{
    public static void MapBots(this WebApplication app, IIdentityStores identity)
    {
        // Mint: admin token + name + room → 201 with the one-time bot_ token.
        app.MapPost("/bots", (string? token, string? name, string? room) =>
        {
            if (!IsAdmin(identity, token))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(room)
                || name.Length > SfuClaim.MaxNameLength)
                return Results.BadRequest();
            var (bot, botToken) = identity.Bots.Mint(name, room);
            return Results.Json(
                new { id = bot.Id, name = bot.Name, discrim = bot.Discriminator, room, token = botToken },
                statusCode: StatusCodes.Status201Created);
        });

        // Listing: admin-gated; revoked bots stay listed (flagged) and the
        // token field does not exist here — it is not recoverable anyway.
        app.MapGet("/bots", (string? token) =>
        {
            if (!IsAdmin(identity, token))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            return Results.Json(identity.Bots.List().Select(row => new
            {
                id = row.Id,
                name = row.Name,
                discrim = row.Discriminator,
                room = row.Room,
                createdMs = row.CreatedMs,
                revoked = row.IsRevoked,
            }));
        });

        // Revoke: admin-gated; unknown or already-dead bots 404.
        app.MapDelete("/bots/{id:long}", (long id, string? token) =>
        {
            if (!IsAdmin(identity, token))
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            return identity.Bots.Revoke(id) ? Results.Ok() : Results.NotFound();
        });
    }

    private static bool IsAdmin(IIdentityStores identity, string? token)
    {
        var userId = identity.Sessions.Resolve(token ?? "");
        if (userId is null)
            return false;
        var user = identity.Users.Find(userId.Value);
        return user is not null && UserRoles.IsAdmin(user.Role);
    }
}
