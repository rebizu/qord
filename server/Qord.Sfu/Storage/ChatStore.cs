namespace Qord.Sfu.Storage;

/// <summary>One chat message as stored and replayed. Timestamps are Unix ms;
/// SenderUid is the claiming account's id, 0 for anonymous (M0-style)
/// senders. Deleted marks a moderation tombstone: text cleared, the row
/// kept so history renders a placeholder (moderation-core_20260929).
/// EditedMs is the server-stamped last-edit time, 0 = never
/// (message-editing_20261005).</summary>
public sealed record ChatMessage(string Sender, string Text, long TsMs, long SenderUid = 0, long Id = 0, bool Deleted = false, long EditedMs = 0)
{
    /// <summary>The account id attributed on the wire; null when anonymous.</summary>
    public long? AttributedUser => SenderUid == 0 ? null : SenderUid;
}

/// <summary>A message row plus the room it lives in (MSGDEL cross-room
/// guard, moderation-core_20260929).</summary>
public sealed record StoredMessage(ChatMessage Message, string Room);

/// <summary>One page of strictly-older history (history-pagination_20261005):
/// the messages and an honest remaining flag — the client's "load older"
/// control hides only when the history is exhausted.</summary>
public sealed record ChatPage(IReadOnlyList<ChatMessage> Messages, bool Remaining);

/// <summary>Chat persistence (MVP: "text chat persisted", handoff §5 M0).</summary>
public interface IChatStore
{
    Task<long> AppendAsync(string room, string sender, string text, long tsMs);

    /// <summary>Appends a message attributed to an account (users-invites_20260922);
    /// returns the stored row id (the MSGDEL handle, moderation-core_20260929).</summary>
    Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs);

    /// <summary>One message row with its room (MSGDEL authorization reads it).</summary>
    StoredMessage? FindMessage(long id);

    /// <summary>Tombstones a message: text cleared, deleted set — the FTS
    /// triggers retire the text from the index (moderation-core_20260929).</summary>
    Task TombstoneAsync(long id);

    /// <summary>Edits a message (message-editing_20261005): overwrites the
    /// text and stamps the server-provided edited_ms — but ONLY on a
    /// non-tombstoned row whose sender_uid equals <paramref name="senderUid"/>
    /// (author-only is the wire rule; the seam refuses any mismatch, and
    /// uid 0 — anonymous — matches nothing). The FTS triggers reindex on the
    /// UPDATE. False = refused (wrong author, tombstone, unknown row).</summary>
    Task<bool> EditAsync(long id, long senderUid, string text, long editedMs);

    /// <summary>Returns up to <paramref name="limit"/> newest messages for the
    /// room, ordered oldest → newest (ready for replay).</summary>
    Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit);

    /// <summary>Up to <paramref name="limit"/> messages strictly older than
    /// <paramref name="beforeId"/> (a stored row id — the MSGDEL handle),
    /// oldest → newest: the AUTH backfill's wire order. Remaining is true
    /// when even older messages exist.</summary>
    Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit);

    /// <summary>Full-text search within one room (message-search_20260923):
    /// best-first ranked hits. Query syntax handling is the store's business
    /// (the SQLite store degrades broken FTS5 syntax to a phrase match).</summary>
    Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20);

    /// <summary>Bulk purge (moderation-completion_20260930): HARD-deletes
    /// the room's newest <paramref name="last"/> messages (optionally only
    /// one user's), returning the count. The FTS/reaction cleanup triggers
    /// fire per deleted row; no tombstones.</summary>
    Task<long> PurgeAsync(string room, long? user, int last);
}

/// <summary>In-memory chat store for tests and tokenless demos.</summary>
public sealed class InMemoryChatStore : IChatStore
{
    private readonly object _gate = new();
    private readonly Dictionary<string, List<ChatMessage>> _rooms = new(StringComparer.Ordinal);

    private long _nextId;

    public Task<long> AppendAsync(string room, string sender, string text, long tsMs)
        => AppendAsync(room, sender, null, text, tsMs);

    public Task<long> AppendAsync(string room, string sender, long? senderUid, string text, long tsMs)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(room, out var list))
                _rooms[room] = list = new List<ChatMessage>();
            var id = ++_nextId;
            list.Add(new ChatMessage(sender, text, tsMs, senderUid ?? 0, id));
            return Task.FromResult(id);
        }
    }

    public StoredMessage? FindMessage(long id)
    {
        lock (_gate)
        {
            foreach (var (room, list) in _rooms)
            {
                var found = list.FirstOrDefault(m => m.Id == id);
                if (found is not null)
                    return new StoredMessage(found, room);
            }
            return null;
        }
    }

    public Task TombstoneAsync(long id)
    {
        lock (_gate)
        {
            foreach (var list in _rooms.Values)
            {
                var index = list.FindIndex(m => m.Id == id);
                if (index >= 0)
                {
                    list[index] = list[index] with { Text = "", Deleted = true };
                    break;
                }
            }
        }
        return Task.CompletedTask;
    }

    public Task<bool> EditAsync(long id, long senderUid, string text, long editedMs)
    {
        lock (_gate)
        {
            foreach (var list in _rooms.Values)
            {
                var index = list.FindIndex(m => m.Id == id);
                if (index >= 0)
                {
                    var row = list[index];
                    if (row.Deleted || row.SenderUid != senderUid || senderUid == 0)
                        return Task.FromResult(false);
                    list[index] = row with { Text = text, EditedMs = editedMs };
                    return Task.FromResult(true);
                }
            }
            return Task.FromResult(false);
        }
    }

    public Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(room, out var list))
                return Task.FromResult<IReadOnlyList<ChatMessage>>(Array.Empty<ChatMessage>());
            IReadOnlyList<ChatMessage> recent = list.Skip(Math.Max(0, list.Count - limit)).ToList();
            return Task.FromResult(recent);
        }
    }

    public Task<ChatPage> PageBeforeAsync(string room, long beforeId, int limit)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(room, out var list))
                return Task.FromResult(new ChatPage(Array.Empty<ChatMessage>(), false));
            var older = list.Where(m => m.Id < beforeId).ToList();
            var remaining = older.Count > limit;
            var page = remaining ? older.TakeLast(limit).ToList() : older;
            IReadOnlyList<ChatMessage> messages = page;
            return Task.FromResult(new ChatPage(messages, remaining));
        }
    }

    public Task<long> PurgeAsync(string room, long? user, int last)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(room, out var list))
                return Task.FromResult(0L);
            // last-N semantics: remove the NEWEST `last` matching messages.
            var matching = list.Where(m => user is null || user.Value == 0 || m.SenderUid == user.Value).ToList();
            var toRemove = matching.TakeLast(Math.Max(0, last)).ToHashSet();
            list.RemoveAll(toRemove.Contains);
            return Task.FromResult((long)toRemove.Count);
        }
    }

    /// <summary>Plain contains-scan, newest first — in-memory stands in for
    /// the FTS5 store in loopback tests; no ranking fidelity required.</summary>
    public Task<IReadOnlyList<ChatSearchRow>> SearchAsync(string room, string query, int limit = 20)
    {
        lock (_gate)
        {
            IReadOnlyList<ChatSearchRow> hits;
            if (!_rooms.TryGetValue(room, out var list))
            {
                hits = Array.Empty<ChatSearchRow>();
            }
            else
            {
                hits = list.Select((m, i) => (Message: m, Index: i))
                    .Where(entry => entry.Message.Text.Contains(query, StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(entry => entry.Index)
                    .Take(Math.Clamp(limit, 1, 50))
                    .Select(entry => new ChatSearchRow(entry.Index + 1, room, entry.Message.Sender,
                        entry.Message.TsMs, entry.Message.Text))
                    .ToList();
            }
            return Task.FromResult(hits);
        }
    }
}
