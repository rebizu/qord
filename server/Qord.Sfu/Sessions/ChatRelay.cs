using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>Server→client chat line: `MSG from= ts= text=` — text is
/// URI-escaped so free text cannot break the line grammar. Claimed senders
/// additionally carry ` user=` (users-invites_20260922).</summary>
public static class ChatRelay
{
    public static string Line(string from, long tsMs, string text, long? senderUid = null)
        => Protocol.SfuLines.Chat(from, tsMs, text, senderUid);

    /// <summary>Persisted message reaches every room member, the sender
    /// included — clients render only what the server feeds back.</summary>
    public static Task RelayAsync(RoomRegistry rooms, string roomName, string from, long? senderUid, string text, long tsMs)
        => RoomRelay.BroadcastAsync(rooms, roomName, Line(from, tsMs, text, senderUid));
}
