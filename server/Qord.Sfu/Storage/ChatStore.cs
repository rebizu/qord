namespace Qord.Sfu.Storage;

/// <summary>One chat message as stored and replayed. Timestamps are Unix ms.</summary>
public sealed record ChatMessage(string Sender, string Text, long TsMs);

/// <summary>Chat persistence (MVP: "text chat persisted", handoff §5 M0).</summary>
public interface IChatStore
{
    Task AppendAsync(string room, string sender, string text, long tsMs);

    /// <summary>Returns up to <paramref name="limit"/> newest messages for the
    /// room, ordered oldest → newest (ready for replay).</summary>
    Task<IReadOnlyList<ChatMessage>> RecentAsync(string room, int limit);
}

/// <summary>In-memory chat store for tests and tokenless demos.</summary>
public sealed class InMemoryChatStore : IChatStore
{
    private readonly object _gate = new();
    private readonly Dictionary<string, List<ChatMessage>> _rooms = new(StringComparer.Ordinal);

    public Task AppendAsync(string room, string sender, string text, long tsMs)
    {
        lock (_gate)
        {
            if (!_rooms.TryGetValue(room, out var list))
                _rooms[room] = list = new List<ChatMessage>();
            list.Add(new ChatMessage(sender, text, tsMs));
        }
        return Task.CompletedTask;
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
}
