using Qord.Sfu.Storage;

namespace Qord.Sfu.Rooms;

/// <summary>A connection's identity as far as rooms are concerned. The
/// WebSocket session implements this; tests use fakes.</summary>
public interface ISfuSession
{
    string Name { get; set; }

    /// <summary>Set while the session holds a room membership.</summary>
    string? RoomName { get; set; }

    /// <summary>The claimed account on this connection; null for anonymous
    /// (M0-style legacy) sessions (users-invites_20260922).</summary>
    QordUser? User { get; }

    /// <summary>Stable per-connection identity (watch-together_20260924):
    /// the watch presenter lock keys on this, so another connection of the
    /// same account can never end someone else's session.</summary>
    string ConnectionId { get; }
}
