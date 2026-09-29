using Dapper;

namespace Qord.Sfu.Storage;

/// <summary>mod_actions row kinds (moderation-core_20260929). `ban` gates
/// entry (AUTH/JOIN/CLAIM); `voice_mute` gates audio PUBLISH/SUBSCRIBE.</summary>
public static class ModActionKind
{
    public const string Ban = "ban";
    public const string VoiceMute = "voice_mute";
}

/// <summary>One moderation action: room-scoped, account-scoped, optionally
/// timed (expires_ms NULL = permanent).</summary>
public sealed record ModAction(
    long Id,
    string Room,
    long UserId,
    string Kind,
    long? ExpiresMs,
    string? Reason,
    string? CreatedBy,
    long CreatedMs);

/// <summary>Moderation action persistence (room-scoped bans/voice mutes).
/// Everything DB-backed so clustering inherits moderation for free.</summary>
public interface IModStore
{
    /// <summary>Records an action; the lookup answers "is there an active
    /// one", so re-banning just adds a row and removal retires them all.</summary>
    ModAction Add(string room, long userId, string kind, long? expiresMs, string? reason, string? createdBy);

    /// <summary>The active action for (room, user, kind) at nowMs, or null —
    /// expired rows answer null here (lazy expiry).</summary>
    ModAction? ActiveLookup(string room, long userId, string kind, long nowMs);

    /// <summary>Active rows of one kind in a room (BANLIST: newest first).</summary>
    IReadOnlyList<ModAction> ListActive(string room, string kind, long nowMs);

    /// <summary>Retires every row for (room, user, kind); true when any existed.</summary>
    bool Remove(string room, long userId, string kind);

    /// <summary>Deletes expired rows across all rooms/kinds; returns the count.</summary>
    int SweepExpired(long nowMs);
}

/// <summary>Dapper-backed moderation store (moderation-core_20260929).
/// Enforcement reads are LAZY: expiry is checked at lookup time, so a timed
/// ban retires itself without any timer; SweepExpired is the hourly
/// tidy-up that keeps the table from growing forever. Everything DB-backed
/// so clustering inherits moderation for free.</summary>
public sealed class SqliteModStore : IModStore
{
    private const string SelectAction =
        """
        SELECT id AS Id, room AS Room, user_id AS UserId, kind AS Kind,
               expires_ms AS ExpiresMs, reason AS Reason,
               created_by AS CreatedBy, created_ms AS CreatedMs
        FROM mod_actions
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteModStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteModStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Records an action; later rows win nothing — the lookup
    /// answers "is there an active one", so re-banning just adds a row and
    /// removal retires them all.</summary>
    public ModAction Add(string room, long userId, string kind, long? expiresMs, string? reason, string? createdBy)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO mod_actions (room, user_id, kind, expires_ms, reason, created_by, created_ms)
            VALUES (@room, @userId, @kind, @expiresMs, @reason, @createdBy, @createdMs);
            SELECT last_insert_rowid()
            """,
            new
            {
                room,
                userId,
                kind,
                expiresMs,
                reason,
                createdBy,
                createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            });
        return connection.QuerySingle<ModAction>($"{SelectAction} WHERE id = @id", new { id });
    }

    /// <summary>The active action for (room, user, kind) at <paramref
    /// name="nowMs"/>, or null — expired rows answer null here (lazy
    /// expiry) without needing the sweep.</summary>
    public ModAction? ActiveLookup(string room, long userId, string kind, long nowMs)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ModAction>(
            $"{SelectAction} WHERE room = @room AND user_id = @userId AND kind = @kind"
            + " AND (expires_ms IS NULL OR expires_ms > @nowMs)"
            + " ORDER BY id DESC LIMIT 1",
            new { room, userId, kind, nowMs });
    }

    /// <summary>Active rows of one kind in a room (BANLIST listing order:
    /// newest first), expired rows excluded.</summary>
    public IReadOnlyList<ModAction> ListActive(string room, string kind, long nowMs)
    {
        using var connection = _db.Open();
        return connection.Query<ModAction>(
            $"{SelectAction} WHERE room = @room AND kind = @kind"
            + " AND (expires_ms IS NULL OR expires_ms > @nowMs)"
            + " ORDER BY id DESC",
            new { room, kind, nowMs }).AsList();
    }

    /// <summary>Retires every row for (room, user, kind); true when any
    /// existed (UNBAN/UNMUTE report "was there something to lift").</summary>
    public bool Remove(string room, long userId, string kind)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM mod_actions WHERE room = @room AND user_id = @userId AND kind = @kind",
            new { room, userId, kind }) > 0;
    }

    /// <summary>Deletes expired rows across all rooms/kinds; returns the
    /// count. Hourly, Program.cs only — never in tests.</summary>
    public int SweepExpired(long nowMs)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM mod_actions WHERE expires_ms IS NOT NULL AND expires_ms <= @nowMs",
            new { nowMs });
    }
}
