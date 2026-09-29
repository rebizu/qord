using System.Data.Common;
using Dapper;

namespace Qord.Sfu.Storage;

/// <summary>One message's reaction aggregate for a single emoji: the true
/// count plus the first ≤ MaxNames reactor display names (the wire carries
/// names only to the cap — the client renders "+N more", reactions_20260929).</summary>
public sealed record ReactionSummary(string Emoji, int Count, IReadOnlyList<string> Names);

/// <summary>Result of a react: whether the pair was newly added, plus the
/// emoji's post-apply aggregate (the REACTED/UNREACTED broadcast material).</summary>
public sealed record ReactResult(bool Added, string Emoji, int Count, IReadOnlyList<string> Names);

/// <summary>One backfill aggregate row: (message, emoji) → count + names —
/// the REACTIONS history-replay line shape.</summary>
public sealed record MessageReactionRow(long MessageId, ReactionSummary Summary);

/// <summary>Message reaction persistence (reactions_20260929): one reaction
/// per (message, user, emoji). Idempotent at both ends — races are answers,
/// never conflict errors.</summary>
public interface IReactionStore
{
    /// <summary>Reactor names carried per aggregate; the count stays honest
    /// beyond the cap.</summary>
    const int MaxNames = 10;

    /// <summary>Adds the (message, user, emoji) row when absent and returns
    /// the emoji's aggregate.</summary>
    ReactResult React(long messageId, long userId, string emoji, long createdMs);

    /// <summary>Removes the (message, user, emoji) row when present and
    /// returns the emoji's remaining count.</summary>
    (bool Removed, string Emoji, int Count) Unreact(long messageId, long userId, string emoji);

    /// <summary>All emoji aggregates for one message, first-reacted first.</summary>
    IReadOnlyList<ReactionSummary> Summaries(long messageId);

    /// <summary>Flat aggregates for a set of messages (the history-replay
    /// window): one row per (message, emoji) that has reactions.</summary>
    IReadOnlyList<MessageReactionRow> ForMessages(IReadOnlyCollection<long> messageIds);
}

/// <summary>Dapper-backed message reactions (reactions_20260929): one
/// reaction per (message, user, emoji), many emojis per user. Idempotent at
/// both ends — a duplicate react is a no-op answer, not a conflict error
/// (storage-conflict rule). Anonymous users (id 0) never hold rows:
/// reactions are attributed, like bans.</summary>
public sealed class SqliteReactionStore : IReactionStore
{
    // The cap lives on the interface; one literal, two reachable names.
    private const int MaxNames = IReactionStore.MaxNames;

    private readonly IDbConnectionFactory _db;

    public SqliteReactionStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteReactionStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Adds the (message, user, emoji) row when absent and returns
    /// the emoji's aggregate. INSERT OR IGNORE makes the UNIQUE race the
    /// idempotent path — races are answers here, never exceptions.</summary>
    public ReactResult React(long messageId, long userId, string emoji, long createdMs)
    {
        if (userId <= 0)
            throw new ArgumentException("reactions require a claimed account", nameof(userId));
        using var connection = _db.Open();
        var added = connection.Execute(
            "INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_ms)"
            + " VALUES (@messageId, @userId, @emoji, @createdMs)",
            new { messageId, userId, emoji, createdMs }) > 0;
        return new ReactResult(added, emoji,
            Count(connection, messageId, emoji), Names(connection, messageId, emoji));
    }

    /// <summary>Removes the (message, user, emoji) row when present and
    /// returns the emoji's remaining count. Removing a pair that isn't there
    /// is an idempotent answer, not an error.</summary>
    public (bool Removed, string Emoji, int Count) Unreact(long messageId, long userId, string emoji)
    {
        if (userId <= 0)
            throw new ArgumentException("reactions require a claimed account", nameof(userId));
        using var connection = _db.Open();
        var removed = connection.Execute(
            "DELETE FROM reactions WHERE message_id = @messageId AND user_id = @userId AND emoji = @emoji",
            new { messageId, userId, emoji }) > 0;
        return (removed, emoji, Count(connection, messageId, emoji));
    }

    /// <summary>All emoji aggregates for one message, first-reacted first.</summary>
    public IReadOnlyList<ReactionSummary> Summaries(long messageId)
        => ForMessages([messageId]).Where(r => r.MessageId == messageId).Select(r => r.Summary).ToList();

    /// <summary>Flat aggregates for a set of messages (the history-replay
    /// window): one row per (message, emoji) that has reactions, messages
    /// and emojis in first-reaction order. Ids interpolate — they are longs
    /// from the caller's own query, never user text.</summary>
    public IReadOnlyList<MessageReactionRow> ForMessages(IReadOnlyCollection<long> messageIds)
    {
        if (messageIds.Count == 0)
            return [];
        var ids = string.Join(',', messageIds);
        using var connection = _db.Open();
        var counts = connection.Query(
            $"SELECT message_id AS MessageId, emoji AS Emoji, COUNT(*) AS Count"
            + $" FROM reactions WHERE message_id IN ({ids})"
            + " GROUP BY message_id, emoji ORDER BY MIN(id)");
        var names = connection.Query(
            $"SELECT r.message_id AS MessageId, r.emoji AS Emoji, u.name AS Name"
            + " FROM reactions r JOIN users u ON u.id = r.user_id"
            + $" WHERE r.message_id IN ({ids}) ORDER BY r.id");
        var namesByGroup = new Dictionary<(long, string), List<string>>();
        foreach (var row in names)
        {
            var key = ((long)row.MessageId, (string)row.Emoji);
            if (!namesByGroup.TryGetValue(key, out var list))
                namesByGroup[key] = list = [];
            if (list.Count < MaxNames)
                list.Add((string)row.Name);
        }
        return counts.Select(r => new MessageReactionRow(
            (long)r.MessageId,
            new ReactionSummary((string)r.Emoji, (int)(long)r.Count,
                namesByGroup.GetValueOrDefault(((long)r.MessageId, (string)r.Emoji)) ?? []))).ToList();
    }

    private static int Count(DbConnection connection, long messageId, string emoji)
        => connection.QuerySingle<int>(
            "SELECT COUNT(*) FROM reactions WHERE message_id = @messageId AND emoji = @emoji",
            new { messageId, emoji });

    private static IReadOnlyList<string> Names(DbConnection connection, long messageId, string emoji)
        => connection.Query<string>(
            "SELECT u.name FROM reactions r JOIN users u ON u.id = r.user_id"
            + " WHERE r.message_id = @messageId AND r.emoji = @emoji ORDER BY r.id LIMIT @limit",
            new { messageId, emoji, limit = MaxNames }).AsList();
}
