namespace Qord.Sfu.Rooms;

/// <summary>A connection's identity as far as rooms are concerned. The
/// WebSocket session implements this; tests use fakes.</summary>
public interface ISfuSession
{
    string Name { get; set; }

    /// <summary>Set while the session holds a room membership.</summary>
    string? RoomName { get; set; }
}
