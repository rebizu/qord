using Qord.Sfu.Rooms;

namespace Qord.Sfu.Sessions;

/// <summary>
/// Turns registry events into server→client lines for everyone else in the
/// affected room: JOINED/LEFT. Event handlers fire on the room's own threads,
/// so sends are fire-and-forget — fine at conference-room scale; M1 moves
/// fan-out onto the session write queues.
/// </summary>
public sealed class RoomBroadcaster
{
    private readonly RoomRegistry _rooms;

    public RoomBroadcaster(RoomRegistry rooms)
    {
        _rooms = rooms;
        rooms.Event += Broadcast;
    }

    private void Broadcast(RoomEvent e)
    {
        if (e.Kind is not (RoomEventKind.MemberJoined or RoomEventKind.MemberLeft))
            return;
        if (!_rooms.TryGetRoom(e.Room, out var room) || room is null)
            return;

        var line = e.Kind == RoomEventKind.MemberJoined
            ? Protocol.SfuLines.Joined(e.MemberName)
            : Protocol.SfuLines.Left(e.MemberName);

        foreach (var member in room.Members.ToList())
        {
            if (member is not WebSocketSession ws)
                continue;
            // The originator already got its own reply (OK for join); the
            // leaver is on their way out. Exclude by session identity —
            // display names are not unique.
            if (e.Member is not null
                ? ReferenceEquals(member, e.Member)
                : string.Equals(member.Name, e.MemberName, StringComparison.Ordinal))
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
            // a stalled/gone socket must not break the broadcast
        }
    }
}
