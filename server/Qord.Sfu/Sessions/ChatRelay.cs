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
    public static Task RelayAsync(RoomRegistry rooms, string roomName, string from, string text, long tsMs)
        => RoomRelay.BroadcastAsync(rooms, roomName, Line(from, tsMs, text));
}
