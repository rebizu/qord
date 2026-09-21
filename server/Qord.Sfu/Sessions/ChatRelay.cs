using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>Server→client chat line: `MSG from= ts= text=` — text is
/// URI-escaped so free text cannot break the line grammar.</summary>
public static class ChatRelay
{
    public static string Line(string from, long tsMs, string text)
        => $"MSG from={Uri.EscapeDataString(from)} ts={tsMs} text={Uri.EscapeDataString(text)}";

    /// <summary>Persisted message reaches every room member, the sender
    /// included — clients render only what the server feeds back.</summary>
    public static async Task RelayAsync(RoomRegistry rooms, string roomName, string from, string text, long tsMs)
    {
        if (!rooms.TryGetRoom(roomName, out var room) || room is null)
            return;
        var line = Line(from, tsMs, text);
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
            // a stalled/gone socket must not break the relay
        }
    }
}
