namespace Qord.Sfu.Rooms;

/// <summary>Registry of live rooms. Rooms are created on first join and
/// removed when their last member leaves.</summary>
public sealed class RoomRegistry
{
    private readonly object _gate = new();
    private readonly Dictionary<string, Room> _rooms = new(StringComparer.Ordinal);

    /// <summary>Fan these through to room members as server→client lines.</summary>
    public event Action<RoomEvent>? Event;

    public Room Join(ISfuSession session, string roomName)
    {
        if (string.IsNullOrWhiteSpace(roomName))
            throw new ArgumentException("room name required", nameof(roomName));

        lock (_gate)
        {
            if (session.RoomName is not null)
                throw new InvalidOperationException(
                    $"session '{session.Name}' is already in room '{session.RoomName}'");

            if (!_rooms.TryGetValue(roomName, out var room))
            {
                room = new Room(roomName);
                room.Event += e => Event?.Invoke(e);
                _rooms[roomName] = room;
            }

            room.Add(session);
            session.RoomName = roomName;
            return room;
        }
    }

    public void Leave(ISfuSession session)
    {
        if (session.RoomName is null)
            return;

        lock (_gate)
        {
            if (!_rooms.TryGetValue(session.RoomName, out var room))
            {
                session.RoomName = null;
                return;
            }

            room.UnpublishAllInternal(session);
            room.Remove(session);
            session.RoomName = null;
            if (room.Members.Count == 0)
                _rooms.Remove(room.Name);
        }
    }

    /// <summary>A snapshot of the live members of one room (moderation-core_
    /// 20260929): kick/ban/mute resolve their targets against this.</summary>
    public IReadOnlyList<ISfuSession> MembersSnapshot(string roomName)
    {
        lock (_gate)
        {
            return _rooms.TryGetValue(roomName, out var room)
                ? room.Members.ToList()
                : [];
        }
    }

    /// <summary>Every connected, joined session across all rooms — the
    /// channel registry's broadcast fan-out (channel-lifecycle_20260929):
    /// a CHANNEL mutation concerns the whole server, not one room.</summary>
    public IReadOnlyList<ISfuSession> AllMembers()
    {
        lock (_gate)
        {
            var seen = new HashSet<ISfuSession>();
            foreach (var room in _rooms.Values)
            {
                foreach (var member in room.Members)
                    seen.Add(member);
            }
            return seen.ToList();
        }
    }

    public bool TryGetRoom(string roomName, out Room? room)
    {
        lock (_gate)
        {
            if (_rooms.TryGetValue(roomName, out var r))
            {
                room = r;
                return true;
            }
            room = null;
            return false;
        }
    }

    /// <summary>Names of every live room (≥1 member) — the cluster
    /// heartbeat's refresh set (clustering_20260930): only rooms with
    /// local live members keep their claims alive.</summary>
    public IReadOnlyList<string> RoomNames()
    {
        lock (_gate)
            return _rooms.Keys.ToList();
    }

    /// <summary>Moves a live room to its new name (clustering_20260930
    /// registry-rename replay): same Room object, same members, new key;
    /// every member session's RoomName follows. No-op when the room is
    /// not live here (replay on non-owning nodes, or a missed event for a
    /// room nobody has joined since). Idempotent.</summary>
    public bool Rename(string oldName, string newName)
    {
        if (oldName == newName)
            return true;
        lock (_gate)
        {
            if (!_rooms.Remove(oldName, out var room))
                return false;
            room.Rename(newName);
            _rooms[newName] = room;
            foreach (var member in room.Members)
                member.RoomName = newName;
            return true;
        }
    }
}
