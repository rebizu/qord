using Dapper;
using Npgsql;

namespace Qord.Sfu.Storage;

/// <summary>Postgres-backed audit trail (moderation-completion_20260930).
/// Materialization per the storage-track PG rules: quoted aliases, exact
/// reader-shape intermediate, NULL bigint materializing as 0 — mapped to
/// null on the way out.</summary>
public sealed class PgAuditStore : IAuditStore
{
    private const string SelectAudit =
        """
        SELECT id AS "Id", actor_user AS "ActorUser", actor_name AS "ActorName",
               action AS "Action", room AS "Room", target AS "Target",
               detail AS "Detail", ok::bigint AS "Ok", created_ms AS "CreatedMs"
        FROM audit_log
        """;

    private sealed record Row(long Id, long ActorUser, string ActorName, string Action, string? Room, string? Target, string? Detail, long Ok, long CreatedMs);

    private readonly IDbConnectionFactory _db;

    public PgAuditStore(IDbConnectionFactory db) => _db = db;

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
        var rows = connection.Query<Row>(
            $"{SelectAudit}"
            + " WHERE (@actor IS NULL OR actor_user = @actor)"
            + " AND (@room IS NULL OR room = @room)"
            + " AND (@action IS NULL OR action = @action)"
            + " ORDER BY id DESC LIMIT @limit",
            new { actor, room, action, limit });
        return rows.Select(r => new AuditRow(
            r.Id,
            r.ActorUser == 0 ? null : r.ActorUser,
            r.ActorName,
            r.Action, r.Room, r.Target, r.Detail, r.Ok, r.CreatedMs)).ToList();
    }
}
