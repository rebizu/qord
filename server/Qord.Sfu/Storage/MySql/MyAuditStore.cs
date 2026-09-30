using Dapper;
using MySqlConnector;

namespace Qord.Sfu.Storage;

/// <summary>MySQL-backed audit trail (moderation-completion_20260930).
/// Aliases keep their case; ok casts to SIGNED for the long shape.</summary>
public sealed class MyAuditStore : IAuditStore
{
    private const string SelectAudit =
        """
        SELECT id AS Id, actor_user AS ActorUser, actor_name AS ActorName,
               action AS Action, room AS Room, target AS Target,
               detail AS Detail, CAST(ok AS SIGNED) AS Ok, created_ms AS CreatedMs
        FROM audit_log
        """;

    private readonly IDbConnectionFactory _db;

    public MyAuditStore(IDbConnectionFactory db) => _db = db;

    public void Append(long? actorUser, string? actorName, string action, string? room, string? target, string? detail, bool ok)
    {
        using var connection = _db.Open();
        connection.Execute(
            "INSERT INTO audit_log (actor_user, actor_name, action, room, target, detail, ok, created_ms)"
            + " VALUES (@actorUser, @actorName, @action, @room, @target, @detail, @ok, @createdMs)",
            new { actorUser, actorName, action, room, target, detail, ok = ok ? 1L : 0L, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
    }

    public IReadOnlyList<AuditRow> List(long? actor, string? room, string? action, int limit)
    {
        limit = Math.Clamp(limit, 1, 200);
        using var connection = _db.Open();
        return connection.Query<AuditRow>(
            $"{SelectAudit}"
            + " WHERE (@actor IS NULL OR actor_user = @actor)"
            + " AND (@room IS NULL OR room = @room)"
            + " AND (@action IS NULL OR action = @action)"
            + " ORDER BY id DESC LIMIT @limit",
            new { actor, room, action, limit }).ToList();
    }
}
