using Qord.Sfu.Protocol;

namespace Qord.Sfu.Rooms;

public enum RoomEventKind
{
    MemberJoined,
    MemberLeft,
    Published,
    Unpublished,
    Subscribed,
    Unsubscribed,
}

/// <summary>Fan-out state change inside one room. The session layer turns
/// these into server→client control lines.</summary>
public readonly record struct RoomEvent(
    RoomEventKind Kind,
    string Room,
    string MemberName,
    byte Sid = 0,
    SfuMedia Media = SfuMedia.Video,
    ISfuSession? Member = null);

/// <summary>One publication: a sid a member sends on, with its media type,
/// the sharing kind and the set of subscribers (handoff §2: publish once,
/// copy per subscriber).</summary>
public sealed class Publication
{
    /// <summary>The only publication kind v1 knows; camera publishes stay
    /// kind-less on the wire.</summary>
    public const string ScreenKind = "screen";

    private readonly List<Subscription> _subscriptions = new();

    private Publication(ISfuSession publisher, byte sid, SfuMedia media, int? rung, string? kind)
    {
        Publisher = publisher;
        Sid = sid;
        Media = media;
        Rung = rung;
        Kind = kind;
    }

    public ISfuSession Publisher { get; }
    public byte Sid { get; }
    public SfuMedia Media { get; }

    /// <summary>Simulcast rung for video publications (v1: 1 native, 2 =
    /// 160×120 floor); null for audio.</summary>
    public int? Rung { get; }

    /// <summary>Sharing kind ("screen" for screen shares); null = camera
    /// default. Clients render a distinct screen tile for kind=screen.</summary>
    public string? Kind { get; }
    public IReadOnlyList<Subscription> Subscriptions => _subscriptions;
    public IEnumerable<ISfuSession> Subscribers => _subscriptions.Select(s => s.Session);

    public static Publication Create(ISfuSession publisher, byte sid, SfuMedia media, int? rung, string? kind = null)
        => new(publisher, sid, media, rung, kind);

    /// <summary>Records a subscription, updating the rung in place when the
    /// session already subscribes (honest-adaptation_20260923: a manual rung
    /// override is a re-SUBSCRIBE, not an error).</summary>
    public void AddSubscriber(ISfuSession session, RungSelection rung)
    {
        var index = _subscriptions.FindIndex(s => s.Session == session);
        if (index >= 0)
            _subscriptions[index] = new Subscription(session, rung);
        else
            _subscriptions.Add(new Subscription(session, rung));
    }

    public bool RemoveSubscriber(ISfuSession session)
    {
        var sub = _subscriptions.FirstOrDefault(s => s.Session == session);
        return sub.Session != null && _subscriptions.Remove(sub);
    }
}

/// <summary>A subscriber's attachment to one publication. Rung selection is
/// recorded in M0; the rung picker consumes it from M2 on (v1: 2 rungs).</summary>
public readonly record struct Subscription(ISfuSession Session, RungSelection Rung);

/// <summary>One receiver's channel report for a sid (spec §2.2/§6).</summary>
public readonly record struct ReportEntry(double Loss, ulong RttUs, double BufMs, DateTimeOffset At);

/// <summary>A member's audio presence state (mute/deafen). Defaults are
/// false; state lives with membership and disappears on leave.</summary>
public readonly record struct PresenceState(bool Muted, bool Deafened)
{
    public static readonly PresenceState Default = new(false, false);
}

/// <summary>One room: members, publications per sid, subscriptions. Thread-safe
/// via a single lock — conference-room scale makes this a non-issue and keeps
/// fan-out state coherent.</summary>
public sealed class Room
{
    private readonly object _gate = new();
    private readonly List<ISfuSession> _members = new();
    private readonly Dictionary<byte, Publication> _publications = new();
    private readonly Dictionary<ISfuSession, PresenceState> _presence = new();
    private readonly Dictionary<(ISfuSession Session, byte Sid), ReportEntry> _reports = new();
    private readonly Dictionary<byte, DateTimeOffset> _lastReportRelay = new();
    private readonly Dictionary<byte, uint> _lastKeyframe = new();

    /// <summary>A report influences the merge for this long after arrival.</summary>
    private static readonly TimeSpan ReportFreshWindow = TimeSpan.FromSeconds(10);

    /// <summary>Per-sid relay pacing (spec §2.2: merged REPORT at most 1/500 ms).</summary>
    private static readonly TimeSpan ReportRelayWindow = TimeSpan.FromMilliseconds(500);

    internal Room(string name) => Name = name;

    public string Name { get; private set; }

    /// <summary>Moves the room's identity (clustering_20260930 rename
    /// replay): the registry re-keys around the same live Room, members
    /// keep their sockets. Called under the RoomRegistry gate.</summary>
    internal void Rename(string newName) => Name = newName;

    public IReadOnlyList<ISfuSession> Members
    {
        get { lock (_gate) return _members.ToList(); }
    }

    public event Action<RoomEvent>? Event;

    public void Publish(ISfuSession session, byte sid, SfuMedia media, int? rung, string? kind = null)
    {
        lock (_gate)
        {
            RequireMember(session);
            if (kind is not null)
            {
                if (media != SfuMedia.Video)
                    throw new InvalidOperationException("only video publications can carry a kind");
                if (kind != Publication.ScreenKind)
                    throw new InvalidOperationException($"unknown publication kind '{kind}'");
            }
            if (_publications.ContainsKey(sid))
                throw new InvalidOperationException($"sid {sid} already published in '{Name}'");
            _publications[sid] = Publication.Create(session, sid, media, rung, kind);
            Event?.Invoke(new RoomEvent(RoomEventKind.Published, Name, session.Name, sid, media, session));
        }
    }

    /// <summary>True when the session already owns a live audio publication
    /// (bot-api_20260924: a bot may hold exactly one).</summary>
    public bool HasAudioPublication(ISfuSession session)
    {
        lock (_gate)
            return _publications.Values.Any(p => p.Publisher == session && p.Media == SfuMedia.Audio);
    }

    public void Unpublish(ISfuSession session, byte sid)
    {
        lock (_gate)
        {
            var pub = RequirePublication(session, sid);
            if (pub.Publisher != session)
                throw new InvalidOperationException($"session '{session.Name}' does not own sid {sid}");
            _publications.Remove(sid);
            Event?.Invoke(new RoomEvent(RoomEventKind.Unpublished, Name, session.Name, sid, pub.Media, session));
        }
    }

    /// <summary>Removes every publication a session owns (on leave/disconnect).</summary>
    public List<Publication> UnpublishAll(ISfuSession session)
    {
        lock (_gate)
        {
            var removed = _publications.Values
                .Where(p => p.Publisher == session)
                .ToList();
            foreach (var pub in removed)
            {
                _publications.Remove(pub.Sid);
                Event?.Invoke(new RoomEvent(RoomEventKind.Unpublished, Name, session.Name, pub.Sid, pub.Media, session));
            }
            return removed;
        }
    }

    public void Subscribe(ISfuSession session, byte sid, RungSelection rung)
    {
        lock (_gate)
        {
            RequireMember(session);
            var pub = _publications.TryGetValue(sid, out var p)
                ? p
                : throw new InvalidOperationException($"sid {sid} is not published in '{Name}'");
            pub.AddSubscriber(session, rung);
            Event?.Invoke(new RoomEvent(RoomEventKind.Subscribed, Name, session.Name, sid, pub.Media, session));
        }
    }

    public void Unsubscribe(ISfuSession session, byte sid)
    {
        lock (_gate)
        {
            if (!_publications.TryGetValue(sid, out var pub))
                return;
            if (pub.RemoveSubscriber(session))
                Event?.Invoke(new RoomEvent(RoomEventKind.Unsubscribed, Name, session.Name, sid, pub.Media, session));
        }
    }

    /// <summary>Sets the member's presence and returns it. Requires membership.</summary>
    public PresenceState SetPresence(ISfuSession session, bool muted, bool deafened)
    {
        lock (_gate)
        {
            RequireMember(session);
            var state = new PresenceState(muted, deafened);
            _presence[session] = state;
            return state;
        }
    }

    public PresenceState GetPresence(ISfuSession session)
    {
        lock (_gate)
        {
            return _presence.TryGetValue(session, out var state) ? state : PresenceState.Default;
        }
    }

    /// <summary>Stores a subscriber's report and merges the stored reports of
    /// that sid only (a dual-rung publisher gets one merged report per rung).
    /// Returns false when the sid is unknown or the 500 ms relay window is
    /// still open (the merge is stored either way). Merge rule (handoff §2):
    /// worst loss, max RTT, min buffer.</summary>
    public bool AddReport(ISfuSession session, byte sid, ReportEntry entry, out ReportEntry merged)
    {
        lock (_gate)
        {
            merged = default;
            if (!_publications.ContainsKey(sid))
                return false;

            _reports[(session, sid)] = entry;
            // Reports older than the freshness window no longer influence the
            // merge (a subscriber that stops reporting must not haunt the sid).
            var oldest = DateTimeOffset.UtcNow - ReportFreshWindow;
            var entries = _reports
                .Where(kv => kv.Key.Sid == sid && kv.Value.At >= oldest)
                .Select(kv => kv.Value)
                .ToList();
            merged = new ReportEntry(
                entries.Max(r => r.Loss),
                entries.Max(r => r.RttUs),
                entries.Min(r => r.BufMs),
                entry.At);

            var now = DateTimeOffset.UtcNow;
            if (_lastReportRelay.TryGetValue(sid, out var last) && now - last < ReportRelayWindow)
                return false;
            _lastReportRelay[sid] = now;
            return true;
        }
    }

    /// <summary>Records a keyframe announcement for a sid. Returns false when
    /// the sid is unknown or the session is not its publisher.</summary>
    public bool RecordKeyframe(ISfuSession session, byte sid, uint frameId)
    {
        lock (_gate)
        {
            if (!_publications.TryGetValue(sid, out var pub) || pub.Publisher != session)
                return false;
            _lastKeyframe[sid] = frameId;
            return true;
        }
    }

    /// <summary>Every sid one session publishes (moderation-core_20260929):
    /// MUTE tears them ALL down — the combined camera sid carries mic audio
    /// on a video sid and envelope-only forbids telling them apart.</summary>
    public List<byte> PublicationSidSnapshot(ISfuSession session)
    {
        lock (_gate)
        {
            return _publications.Values
                .Where(p => ReferenceEquals(p.Publisher, session))
                .Select(p => p.Sid)
                .ToList();
        }
    }

    /// <summary>Snapshot of live publications (for the PUBS backfill line).</summary>
    /// <summary>True when this sid is the publisher's highest-rung CAMERA
    /// video publication (wasm-encoder_20261008): session recordings keep
    /// one camera track per person — a ladder publisher would otherwise be
    /// recorded several times and players would sum the interleaved mic
    /// more than once. Screen shares record every rung (shipped behavior:
    /// video-only, per-sid by design).</summary>
    public bool IsTopCameraRung(byte sid)
    {
        lock (_gate)
        {
            if (!_publications.TryGetValue(sid, out var pub) || pub is null) return false;
            if (pub.Media != SfuMedia.Video || pub.Kind == "screen") return true;
            var rung = pub.Rung ?? -1;
            foreach (var p in _publications.Values)
            {
                if (p.Sid != sid && p.Publisher == pub.Publisher &&
                    p.Media == SfuMedia.Video && p.Kind != "screen" &&
                    (p.Rung ?? -1) > rung)
                    return false;
            }
            return true;
        }
    }

    public List<(string Name, byte Sid, SfuMedia Media, int? Rung, string? Kind)> PublicationSnapshot()
    {
        lock (_gate)
        {
            return _publications.Values
                .Select(p => (Name: p.Publisher.Name, Sid: p.Sid, Media: p.Media, Rung: p.Rung, Kind: p.Kind))
                .ToList();
        }
    }

    /// <summary>Snapshot of member names with presence, in join order
    /// (drives the MEMBERS + PRESENCE backfill after AUTH).</summary>
    public List<(string Name, PresenceState Presence)> MemberPresence()
    {
        lock (_gate)
        {
            return _members
                .Select(m => (Name: m.Name, Presence: _presence.TryGetValue(m, out var p) ? p : PresenceState.Default))
                .ToList();
        }
    }

    public Publication? FindPublication(byte sid)
    {
        lock (_gate)
        {
            return _publications.TryGetValue(sid, out var pub) ? pub : null;
        }
    }

    public bool TryGetPublication(byte sid, out Publication? pub)
    {
        lock (_gate)
        {
            if (_publications.TryGetValue(sid, out var p))
            {
                pub = p;
                return true;
            }
            pub = null;
            return false;
        }
    }

    internal void Add(ISfuSession session)
    {
        lock (_gate)
        {
            _members.Add(session);
            Event?.Invoke(new RoomEvent(RoomEventKind.MemberJoined, Name, session.Name, Member: session));
        }
    }

    internal bool Remove(ISfuSession session)
    {
        lock (_gate)
        {
            foreach (var pub in _publications.Values)
            {
                // A dropping viewer unsubscribes implicitly; the publisher
                // still needs the count change (VIEWERS relay).
                if (pub.RemoveSubscriber(session))
                    Event?.Invoke(new RoomEvent(RoomEventKind.Unsubscribed, Name, session.Name, pub.Sid, pub.Media, session));
            }
            _presence.Remove(session);
            foreach (var key in _reports.Keys.Where(k => k.Session == session).ToList())
                _reports.Remove(key);
            var removed = _members.Remove(session);
            if (removed)
                Event?.Invoke(new RoomEvent(RoomEventKind.MemberLeft, Name, session.Name, Member: session));
            return removed;
        }
    }

    internal List<Publication> UnpublishAllInternal(ISfuSession session) => UnpublishAll(session);

    private void RequireMember(ISfuSession session)
    {
        if (!_members.Contains(session))
            throw new InvalidOperationException($"session '{session.Name}' is not a member of '{Name}'");
    }

    private Publication RequirePublication(ISfuSession session, byte sid)
        => _publications.TryGetValue(sid, out var pub)
            ? pub
            : throw new InvalidOperationException($"sid {sid} is not published in '{Name}'");
}
