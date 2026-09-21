using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>Broadcasts a control line to every member of a room, sender
/// included — clients render server-fed state only. Fire-and-forget sends;
/// a stalled socket must never block the relay.</summary>
public static class RoomRelay
{
    public static async Task BroadcastAsync(RoomRegistry rooms, string roomName, string line)
    {
        if (!rooms.TryGetRoom(roomName, out var room) || room is null)
            return;
        foreach (var member in room.Members.ToList())
        {
            if (member is not WebSocketSession ws)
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
