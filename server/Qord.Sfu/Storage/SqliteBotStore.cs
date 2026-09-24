using Dapper;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>One bot row for the admin list: the account identity, its fixed
/// room, and the revocation flag (the account itself is never deleted).</summary>
public sealed record BotInfo(long Id, long UserId, string Name, string Discriminator, string Room, long CreatedMs, long Revoked)
{
    /// <summary>True once an admin revoked the bot token.</summary>
    public bool IsRevoked => Revoked != 0;
};

/// <summary>Dapper-backed bot account store (bot-api_20260924): mints bot
/// users (role `bot`) with a `bot_` token hashed at rest and standing
/// membership in one room; resolves raw tokens at AUTH time; revocation
/// invalidates the token without deleting the account.</summary>
public sealed class SqliteBotStore
{
    private const string SelectBot =
        """
        SELECT b.id AS Id, b.user_id AS UserId, u.name AS Name,
               u.discrim AS Discriminator, b.room AS Room,
               b.created_ms AS CreatedMs, b.revoked AS Revoked
        FROM bots b JOIN users u ON u.id = b.user_id
        """;

    private readonly QordDb _db;
    private readonly SqliteUserStore _users;

    public SqliteBotStore(string dbPath)
        : this(new QordDb(dbPath))
    {
    }

    public SqliteBotStore(QordDb db)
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
        using var connection = _db.OpenConnection();
        connection.Execute(
            "INSERT INTO bots (user_id, room, token_hash, created_ms) VALUES (@userId, @room, @hash, @createdMs)",
            new { userId = user.Id, room, hash = TokenSecrets.Sha256Hex(token), createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        _users.AddMembership(user.Id, room);
        return (user, token);
    }

    /// <summary>Resolves a raw `bot_` token to its live (unrevoked) bot
    /// account, or null when unknown or revoked.</summary>
    public QordUser? Resolve(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            return null;
        using var connection = _db.OpenConnection();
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
        using var connection = _db.OpenConnection();
        return connection.Query<BotInfo>($"{SelectBot} ORDER BY b.id").ToList();
    }

    /// <summary>Revokes a bot's token; true when it existed and was live.
    /// The users row stays — a revoked bot is a dead credential, not a
    /// deleted account.</summary>
    public bool Revoke(long id)
    {
        using var connection = _db.OpenConnection();
        return connection.Execute(
            "UPDATE bots SET revoked = 1 WHERE id = @id AND revoked = 0",
            new { id }) > 0;
    }
}
