using Qord.Sfu.Rooms;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Sessions;

/// <summary>Cross-channel unread (chat-notifications_20261005): after a MSG
/// relay, every session joined to a DIFFERENT channel whose account holds
/// standing membership in the message's room receives one content-free
/// `ACTIVITY room= name= user= mentioned=` line. The mention flag is a
/// per-RECIPIENT token-boundary scan of the recipient's own display name —
/// text lifecycle for delivery metadata (SEARCH precedent), never content
/// moderation; media payloads are untouched (envelope-only). Anonymous
/// sessions (no account, no standing membership) and non-members get
/// nothing, and the sender's own other-room sessions are skipped — own
/// lines never notify.</summary>
public static class ActivityRelay
{
    public static Task FanoutAsync(RoomRegistry rooms, IIdentityStores identity,
        string room, string fromName, long? senderUid, string text)
    {
        List<Task>? sends = null;
        foreach (var member in rooms.AllMembers().ToList())
        {
            if (member is not WebSocketSession ws || ws.RoomName is null || ws.RoomName == room)
                continue;
            var recipient = ws.User;
            if (recipient is null || recipient.Id == 0)
                continue;
            if (senderUid is long uid && recipient.Id == uid)
                continue;
            if (!identity.Users.IsMember(recipient.Id, room))
                continue;
            sends ??= [];
            var line = Protocol.SfuLines.Activity(room, senderUid, fromName, Mentions(text, recipient.Name));
            sends.Add(SafeSendAsync(ws, line));
        }
        return sends is null ? Task.CompletedTask : Task.WhenAll(sends);
    }

    /// <summary>Token-boundary `@name` match (the TS extractMentions port):
    /// the handle must not be glued to word characters on either side
    /// (`a@rene` is an email, `@reneb` is another handle), case-insensitive;
    /// names with spaces match across the space; regex-special characters
    /// are literal.</summary>
    public static bool Mentions(string text, string name)
    {
        if (string.IsNullOrEmpty(name))
            return false;
        var at = 0;
        while ((at = text.IndexOf('@', at)) >= 0)
        {
            var start = at + 1;
            if (text.Length - start >= name.Length
                && text.Substring(start, name.Length).Equals(name, StringComparison.OrdinalIgnoreCase)
                && (start < 2 || !IsWordChar(text[start - 2]))
                && (start + name.Length == text.Length || !IsWordChar(text[start + name.Length])))
            {
                return true;
            }
            at = start;
        }
        return false;
    }

    private static bool IsWordChar(char c) => char.IsLetterOrDigit(c) || c == '_';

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
