namespace Qord.Sfu.Rooms;

/// <summary>One room's live watch-together session (watch-together_20260924):
/// pure control-plane metadata — the video bytes ride the member-gated HTTP
/// range endpoint, never the control channel. PosMs/Playing are the
/// presenter's last announced state; UpdatedAtMs is the server stamp
/// followers use for drift correction.</summary>
public sealed record WatchSession(
    long RecId,
    long PosMs,
    bool Playing,
    string ControllerId,
    string ControllerLabel,
    long UpdatedAtMs);

/// <summary>Per-room in-memory watch sessions. Ephemeral by design: a
/// restart clears every session (recordings persist, watch state does
/// not). Exactly one session per room; the presenter is locked and
/// control moves only via an explicit handover.</summary>
public sealed class WatchRegistry
{
    private readonly object _gate = new();
    private readonly Dictionary<string, WatchSession> _sessions = new();

    /// <summary>Opens a session; throws (verb layer surfaces as ERR) when
    /// the room already has one live.</summary>
    public WatchSession Start(string room, long recId, string controllerId, string label, long nowMs)
    {
        lock (_gate)
        {
            if (_sessions.ContainsKey(room))
                throw new InvalidOperationException("watch session active");
            var session = new WatchSession(recId, 0, false, controllerId, label, nowMs);
            _sessions[room] = session;
            return session;
        }
    }

    public WatchSession? Get(string room)
    {
        lock (_gate)
        {
            return _sessions.GetValueOrDefault(room);
        }
    }

    /// <summary>Presenter announces a new position/state. Null when the room
    /// has no session or the sender is not the presenter.</summary>
    public WatchSession? Update(string room, string controllerId, long posMs, bool playing, long nowMs)
    {
        lock (_gate)
        {
            if (!_sessions.TryGetValue(room, out var session) || session.ControllerId != controllerId)
                return null;
            var updated = session with { PosMs = posMs, Playing = playing, UpdatedAtMs = nowMs };
            _sessions[room] = updated;
            return updated;
        }
    }

    /// <summary>Presenter hands control to another room member.</summary>
    public WatchSession? Take(string room, string controllerId, string targetConnectionId, string targetLabel, long nowMs)
    {
        lock (_gate)
        {
            if (!_sessions.TryGetValue(room, out var session) || session.ControllerId != controllerId)
                return null;
            var taken = session with { ControllerId = targetConnectionId, ControllerLabel = targetLabel, UpdatedAtMs = nowMs };
            _sessions[room] = taken;
            return taken;
        }
    }

    /// <summary>Presenter ends the session. Null when there is nothing live
    /// or the sender is not the presenter.</summary>
    public WatchSession? Stop(string room, string controllerId, long nowMs)
    {
        lock (_gate)
        {
            if (!_sessions.TryGetValue(room, out var session) || session.ControllerId != controllerId)
                return null;
            _sessions.Remove(room);
            return session with { Playing = false, UpdatedAtMs = nowMs };
        }
    }

    /// <summary>Disconnect cleanup: ends the session only if the departing
    /// member was its presenter; otherwise the watch keeps running.</summary>
    public WatchSession? ForceStopIfController(string room, string controllerId, long nowMs)
    {
        lock (_gate)
        {
            if (!_sessions.TryGetValue(room, out var session) || session.ControllerId != controllerId)
                return null;
            _sessions.Remove(room);
            return session with { Playing = false, UpdatedAtMs = nowMs };
        }
    }
}
