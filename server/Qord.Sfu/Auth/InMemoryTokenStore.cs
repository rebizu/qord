namespace Qord.Sfu.Auth;

/// <summary>Invite/room token store — auth v1 is tokens-only (handoff §8.2).
/// A token grants access to exactly one room.</summary>
public interface ITokenStore
{
    /// <summary>Mints a new token granting access to <paramref name="room"/>.</summary>
    string Mint(string room);

    /// <summary>Returns true when <paramref name="token"/> is valid for <paramref name="room"/>.</summary>
    bool Validate(string token, string room);

    /// <summary>Returns the room's existing token, minting one on first use —
    /// a stable invite across restarts (storage-providers_20260929 moved
    /// this onto the interface; Program composes the family generically).</summary>
    string GetOrCreateRoomToken(string room);
}

/// <summary>In-memory token store (M0 skeleton). The SQLite/Dapper-backed
/// store replaces it behind this same interface.</summary>
public sealed class InMemoryTokenStore : ITokenStore
{
    private readonly Dictionary<string, string> _tokens = new(StringComparer.Ordinal);

    public string Mint(string room)
    {
        var token = $"tok_{Guid.NewGuid():N}";
        _tokens[token] = room;
        return token;
    }

    public bool Validate(string token, string room)
    {
        if (string.IsNullOrWhiteSpace(token) || string.IsNullOrWhiteSpace(room))
            return false;
        return _tokens.TryGetValue(token, out var tokenRoom)
            && string.Equals(tokenRoom, room, StringComparison.Ordinal);
    }

    public string GetOrCreateRoomToken(string room)
    {
        if (_tokens.ContainsValue(room))
            return _tokens.First(kvp => kvp.Value == room).Key;
        var token = Mint(room);
        return token;
    }
}
