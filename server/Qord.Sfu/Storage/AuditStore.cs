using System.Data.Common;
using Dapper;
using Microsoft.Data.Sqlite;

namespace Qord.Sfu.Storage;

/// <summary>One audit-trail entry (moderation-completion_20260930):
/// who did what to whom, in which room, whether it succeeded. Ok uses the
/// house long-0/1 pattern (provider-neutral materialization).</summary>
public sealed record AuditRow(
    long Id,
    long? ActorUser,
    string? ActorName,
    string Action,
    string? Room,
    string? Target,
    string? Detail,
    long Ok,
    long CreatedMs)
{
    public bool IsOk => Ok != 0;
}

/// <summary>The admin-action trail: every admin verb's outcome (success
/// AND refusal) plus moderation lifecycle events. Append-only; the listing
/// filters by actor/room/action and reads newest-first, capped.</summary>
public interface IAuditStore
{
    /// <summary>Records one entry. Best-effort at the call site — an audit
    /// failure must never break the action it records.</summary>
    void Append(long? actorUser, string? actorName, string action, string? room, string? target, string? detail, bool ok);

    /// <summary>Newest-first entries after the optional filters; limit is
    /// clamped server-side (wire cap 200).</summary>
    IReadOnlyList<AuditRow> List(long? actor, string? room, string? action, int limit);
}

/// <summary>Dapper-backed audit trail (SQLite family).</summary>
public sealed class SqliteAuditStore : IAuditStore
{
    private const string SelectAudit =
        """
        SELECT id AS Id, actor_user AS ActorUser, actor_name AS ActorName,
               action AS Action, room AS Room, target AS Target,
               detail AS Detail, ok AS Ok, created_ms AS CreatedMs
        FROM audit_log
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteAuditStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteAuditStore(IDbConnectionFactory db) => _db = db;

    public void Append(long? actorUser, string? actorName, string action, string? room, string? target, string? detail, bool ok)
    {
        using var connection = _db.Open();
        connection.Execute(
            "INSERT INTO audit_log (actor_user, actor_name, action, room, target, detail, ok, created_ms)"
            + " VALUES (@actorUser, @actorName, @action, @room, @target, @detail, @ok, @createdMs)",
            new
            {
                actorUser,
                actorName,
                action,
                room,
                target,
                detail,
                ok = ok ? 1L : 0L,
                createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            });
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
