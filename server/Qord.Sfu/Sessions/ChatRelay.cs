using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>Server→client chat line: `MSG from= ts= text= id=` — text is
/// URI-escaped so free text cannot break the line grammar. Claimed senders
/// additionally carry ` user=` (users-invites_20260922); the stored row id
/// rides every relay as the MSGDEL handle, and tombstone replays carry
/// ` deleted=1` (moderation-core_20260929).</summary>
public static class ChatRelay
{
    public static string Line(string from, long tsMs, string text, long? senderUid = null,
        long? messageId = null, bool deleted = false, long editedMs = 0)
        => Protocol.SfuLines.Chat(from, tsMs, text, senderUid, messageId, deleted, editedMs);

    /// <summary>Persisted message reaches every room member, the sender
    /// included — clients render only what the server feeds back.</summary>
    public static Task RelayAsync(RoomRegistry rooms, string roomName, string from, long? senderUid, string text,
        long tsMs, long? messageId = null)
        => RoomRelay.BroadcastAsync(rooms, roomName, Line(from, tsMs, text, senderUid, messageId));
}
