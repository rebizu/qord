using Qord.Sfu.Rooms;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Sessions;

/// <summary>Server-wide presence (presence-status_20261005): account-level,
/// per-node, in-memory. An account is ONLINE while it holds ≥ 1
/// authenticated live socket; AWAY is a client-driven state (the client
/// owns idle detection — the server never guesses). Transitions broadcast
/// ROSTER_ROW to every authenticated session server-wide: online (first
/// socket), state change, offline (last socket close). Anonymous name-only
/// sessions are invisible — presence requires an attached identity.
/// Restart empties the roster; clients re-announce on reconnect AUTH.</summary>
public sealed class PresenceRegistry
{
    private sealed class Entry
    {
        public string Name = "";
        public bool Bot;
        public int Sessions;
        public bool Away;
    }

    private readonly object _gate = new();
    private readonly Dictionary<long, Entry> _accounts = new();
    private readonly RoomRegistry _rooms;

    public PresenceRegistry(RoomRegistry rooms) => _rooms = rooms;

    /// <summary>An authenticated socket came online; the online transition
    /// fires only on the account-level edge (first socket). The triggering
    /// session is excluded — it learns about itself from the ROSTER
    /// listing, and a self row inside its own AUTH burst would sit between
    /// the backfill's fixed line order.</summary>
    public async Task OnlineAsync(long userId, string name, bool bot, WebSocketSession? except)
    {
        bool announce;
        lock (_gate)
        {
            if (_accounts.TryGetValue(userId, out var entry))
            {
                entry.Sessions++;
                announce = false;
            }
            else
            {
                _accounts[userId] = new Entry { Name = name, Bot = bot, Sessions = 1, Away = false };
                announce = true;
            }
        }
        if (announce)
            await BroadcastAsync(userId, name, "online", bot, except);
    }

    /// <summary>An authenticated socket closed; the offline transition fires
    /// only when the LAST socket of the account goes away.</summary>
    public async Task OfflineAsync(long userId, WebSocketSession? except)
    {
        string name;
        bool bot;
        lock (_gate)
        {
            if (!_accounts.TryGetValue(userId, out var entry))
                return;
            entry.Sessions--;
            if (entry.Sessions > 0)
                return;
            name = entry.Name;
            bot = entry.Bot;
            _accounts.Remove(userId);
        }
        await BroadcastAsync(userId, name, "offline", bot, except);
    }

    public async Task SetStateAsync(long userId, bool away, WebSocketSession? except)
    {
        string name;
        bool bot;
        lock (_gate)
        {
            if (!_accounts.TryGetValue(userId, out var entry))
                return;
            if (entry.Away == away)
                return;
            entry.Away = away;
            name = entry.Name;
            bot = entry.Bot;
        }
        await BroadcastAsync(userId, name, away ? "away" : "online", bot, except);
    }

    /// <summary>The roster snapshot, name-sorted for deterministic listings.</summary>
    public IReadOnlyList<RosterAccount> Snapshot()
    {
        lock (_gate)
        {
            return _accounts
                .Select(kv => new RosterAccount(kv.Key, kv.Value.Name, kv.Value.Bot, kv.Value.Away))
                .OrderBy(a => a.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();
        }
    }

    private async Task BroadcastAsync(long userId, string name, string state, bool bot,
        WebSocketSession? except)
    {
        var line = Protocol.SfuLines.RosterRow(userId, name, state, bot);
        foreach (var member in _rooms.AllMembers().ToList())
        {
            if (member is not WebSocketSession ws || ws.User is null)
                continue; // anonymous sessions are invisible and never receive
            if (!ws.WantsRoster)
                continue; // transitions stream only to sessions that asked (ROSTER = subscribe)
            if (except is not null && ReferenceEquals(ws, except))
                continue; // the triggerer learns about herself from the ROSTER listing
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

/// <summary>One roster entry as served and broadcast.</summary>
public sealed record RosterAccount(long UserId, string Name, bool Bot, bool Away);

