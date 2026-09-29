using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>Broadcasts a control line to every member of a room, sender
/// included — clients render server-fed state only. Fire-and-forget sends;
/// a stalled socket must never block the relay.</summary>
public static class RoomRelay
{
    public static Task BroadcastAsync(RoomRegistry rooms, string roomName, string line)
        => BroadcastExceptAsync(rooms, roomName, line, []);

    /// <summary>Broadcasts to every member EXCEPT the excluded sessions —
    /// the kick/ban path awaits a DIRECT send to its victims first (they
    /// must read why they died before the abort) and then fans out to the
    /// rest without them.</summary>
    public static async Task BroadcastExceptAsync(RoomRegistry rooms, string roomName, string line,
        IReadOnlyCollection<ISfuSession> except)
    {
        if (!rooms.TryGetRoom(roomName, out var room) || room is null)
            return;
        foreach (var member in room.Members.ToList())
        {
            if (member is not WebSocketSession ws || except.Contains(member))
                continue;
            _ = SafeSendAsync(ws, line);
        }
    }

    private static async Task SafeSendAsync(WebSocketSession session, string line)
    {
        try
        {
            await session.SendLineAsync(line);
        }
        catch (Exception)
        {
        }
    }
}
