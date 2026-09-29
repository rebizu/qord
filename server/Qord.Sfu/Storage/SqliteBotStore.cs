using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>One bot row for the admin list. Id is the bot's ACCOUNT id
/// (users.id) — the same id JOINED/MSG/IDENT carry — so admins revoke by the
/// one identifier the wire already exposes, not a second internal one.</summary>
public sealed record BotInfo(long Id, string Name, string Discriminator, string Room, long CreatedMs, long Revoked)
{
    /// <summary>True once an admin revoked the bot token.</summary>
    public bool IsRevoked => Revoked != 0;
};

/// <summary>Bot account persistence: minted `bot_` citizens with hashed
/// tokens and standing membership in one room; revocation invalidates the
/// token without deleting the account.</summary>
public interface IBotStore
{
    /// <summary>Creates a bot account in the room and returns (account, raw
    /// token). The token is shown exactly once — only its SHA-256 is stored.</summary>
    (QordUser User, string Token) Mint(string name, string room);

    /// <summary>Resolves a raw `bot_` token to its live (unrevoked) bot
    /// account, or null when unknown or revoked.</summary>
    QordUser? Resolve(string token);

    /// <summary>Lists every bot (revoked ones included, flagged), oldest first.</summary>
    IReadOnlyList<BotInfo> List();

    /// <summary>Revokes the bot account's token; true when it existed and was
    /// live. The id is the bot's account id.</summary>
    bool Revoke(long id);
}

/// <summary>Dapper-backed bot account store (bot-api_20260924): mints bot
/// users (role `bot`) with a `bot_` token hashed at rest and standing
/// membership in one room; resolves raw tokens at AUTH time; revocation
/// invalidates the token without deleting the account.</summary>
public sealed class SqliteBotStore : IBotStore
{
    private const string SelectBot =
        """
        SELECT u.id AS Id, u.name AS Name, u.discrim AS Discriminator,
               b.room AS Room, b.created_ms AS CreatedMs, b.revoked AS Revoked
        FROM bots b JOIN users u ON u.id = b.user_id
        """;

    private readonly IDbConnectionFactory _db;
    private readonly IUserStore _users;

    public SqliteBotStore(string dbPath)
        : this(new QordDb(dbPath))
    {
    }

    public SqliteBotStore(IDbConnectionFactory db)
    {
        _db = db;
        _users = new SqliteUserStore(db);
    }

    /// <summary>Creates a bot account in <paramref name="room"/> and returns
    /// (account, raw token). The token is shown exactly once — only its
    /// SHA-256 is stored — and the account gets standing membership so the
    /// token alone authenticates into that room.</summary>
    public (QordUser User, string Token) Mint(string name, string room)
    {
        var user = _users.Create(name, UserRoles.Bot);
        var token = TokenSecrets.NewToken("bot");
        using var connection = _db.Open();
        try
        {
            connection.Execute(
                "INSERT INTO bots (user_id, room, token_hash, created_ms) VALUES (@userId, @room, @hash, @createdMs)",
                new { userId = user.Id, room, hash = TokenSecrets.Sha256Hex(token), createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            // UNIQUE(token_hash): 256-bit collisions are not accidental;
            // surfaced for contract uniformity with the other mint paths.
            throw StorageConflicts.Conflict(e);
        }
        _users.AddMembership(user.Id, room);
        return (user, token);
    }

    /// <summary>Resolves a raw `bot_` token to its live (unrevoked) bot
    /// account, or null when unknown or revoked.</summary>
    public QordUser? Resolve(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            """
            SELECT u.id AS Id, u.name AS Name, u.discrim AS Discriminator,
                   u.role AS Role, u.email AS Email, u.created_ms AS CreatedMs
            FROM bots b JOIN users u ON u.id = b.user_id
            WHERE b.token_hash = @hash AND b.revoked = 0
            """,
            new { hash = TokenSecrets.Sha256Hex(token) });
    }

    /// <summary>Lists every bot (revoked ones included, flagged), oldest first.</summary>
    public IReadOnlyList<BotInfo> List()
    {
        using var connection = _db.Open();
        return connection.Query<BotInfo>($"{SelectBot} ORDER BY b.id").ToList();
    }

    /// <summary>Revokes the bot account's token; true when it existed and was
    /// live. <paramref name="id"/> is the bot's account id. The users row
    /// stays — a revoked bot is a dead credential, not a deleted account.</summary>
    public bool Revoke(long id)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE bots SET revoked = 1 WHERE user_id = @id AND revoked = 0",
            new { id }) > 0;
    }
}
