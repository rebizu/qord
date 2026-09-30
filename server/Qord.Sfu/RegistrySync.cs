using System.Net.WebSockets;
using System.Text.Json;
using System.Text.Json.Serialization;
using Qord.Sfu.Protocol;
using Qord.Sfu.Rooms;
using Qord.Sfu.Sessions;
using Qord.Sfu.Storage;

namespace Qord.Sfu;

/// <summary>One event in the registry outbox (clustering_20260930): the
/// minimal descriptor of a channel/category mutation. Nodes re-derive the
/// user-visible state from the SHARED registry tables at replay time, so
/// the payload carries only what the replay can't look up: the op, the
/// channel/category name, the new name on rename, and the acting node
/// (the origin skips its own events — its handler already broadcast).</summary>
public sealed record RegistryEvent(
    [property: JsonPropertyName("op")] string Op,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("to")] string? To,
    [property: JsonPropertyName("by")] string? By);

/// <summary>Per-node registry sync (clustering_20260930): polls the shared
/// <c>registry_events</c> outbox ~once a second and replays each unseen
/// event — the same local CHANNEL broadcast the mutating node's handler
/// fired, plus the live-room effects on the owning node (rename moves the
/// registry entry, archive kicks in place). Category ops replay as nothing:
/// the single-node handlers broadcast nothing either (exact mirror) — the
/// next CHANNELS listing carries them. The cursor starts at the outbox head
/// (registry tables are SHARED, so a booting node is already consistent;
/// live rooms cannot exist before it joined, so missed effects while down
/// have no audience) and events are idempotent row upserts regardless.</summary>
public sealed class RegistrySync
{
    private static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly string _nodeId;
    private readonly IChannelStore _channels;
    private readonly RoomRegistry _rooms;
    private readonly IClusterStore _cluster;
    private long _cursor;

    public RegistrySync(string nodeId, IChannelStore channels, RoomRegistry rooms,
        IClusterStore cluster)
    {
        _nodeId = nodeId;
        _channels = channels;
        _rooms = rooms;
        _cluster = cluster;
        _cursor = cluster.RegistryHead();
    }

    /// <summary>Serializes the descriptor the mutating session attaches to
    /// its store call (the outbox row lands in the mutation's transaction).
    /// One serialization place — the replay side must never guess.</summary>
    public static string EncodeEvent(string op, string name, string? to, string? by) =>
        JsonSerializer.Serialize(new RegistryEvent(op, name, to, by), Json);

    /// <summary>One poll: fetch events after the cursor, apply in order,
    /// advance. Returns the number of events APPLIED (self events and
    /// unparseable rows are skipped, not applied). Program.cs calls this
    /// from its ~1s timer; tests call it directly.</summary>
    public async Task<int> PollOnce(CancellationToken ct = default)
    {
        var applied = 0;
        foreach (var row in _cluster.RegistryEventsSince(_cursor, 200))
        {
            _cursor = row.Id;
            if (await ApplyAsync(row.Payload, ct))
                applied++;
        }
        return applied;
    }

    private async Task<bool> ApplyAsync(string payload, CancellationToken ct)
    {
        RegistryEvent? ev;
        try
        {
            ev = JsonSerializer.Deserialize<RegistryEvent>(payload, Json);
        }
        catch (JsonException)
        {
            return false; // foreign or corrupt row — never crash the poller
        }
        if (ev is null || ev.By == _nodeId)
            return false;

        switch (ev.Op)
        {
            case "channel.create":
            case "channel.update":
                // Live effect first (owning node): a rename moves the room,
                // members keep their sockets and follow the new identity.
                if (ev.To is not null)
                    _rooms.Rename(ev.Name, ev.To);
                await BroadcastChannelRowAsync(_rooms, _channels, ev.To ?? ev.Name, ct);
                return true;
            case "channel.archive":
                // Broadcast precedes the kicks (archive-kick precedent):
                // kicked members are out of AllMembers and would never see
                // the row otherwise.
                await BroadcastChannelRowAsync(_rooms, _channels, ev.Name, ct);
                await KickRoomAsync(_rooms, ev.Name, ct);
                return true;
            case "channel.unarchive":
                await BroadcastChannelRowAsync(_rooms, _channels, ev.Name, ct);
                return true;
            default:
                // category.* — no local effect (single-node mirror).
                return ev.Op.StartsWith("category.", StringComparison.Ordinal);
        }
    }

    /// <summary>The full-row CHANNEL broadcast to every joined session on
    /// THIS node, from the shared registry's current state. The mutating
    /// session's handler reuses this — replay and live emission cannot
    /// drift.</summary>
    internal static async Task BroadcastChannelRowAsync(RoomRegistry rooms, IChannelStore channels,
        string name, CancellationToken ct)
    {
        var row = channels.Find(name);
        if (row is null)
            return;
        var line = SfuLines.ChannelEvent(row.Name, row.Kind, row.Topic, row.Position,
            row.CategoryName, row.CategoryPosition, row.IsAnonymousAllowed, row.IsDiscoverable, row.IsArchived);
        foreach (var member in rooms.AllMembers())
        {
            if (member is not WebSocketSession session)
                continue;
            try
            {
                await session.SendLineAsync(line, ct);
            }
            catch (WebSocketException)
            {
                // Dead socket — its own run loop cleans up.
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                return;
            }
        }
    }

    /// <summary>In-place kick of a room's live members (archive replay and
    /// the archive verb share it): standing membership and sockets survive,
    /// members can JOIN elsewhere.</summary>
    internal static async Task KickRoomAsync(RoomRegistry rooms, string room,
        CancellationToken ct, ISfuSession? except = null)
    {
        foreach (var member in rooms.MembersSnapshot(room))
        {
            if (except is not null && ReferenceEquals(member, except))
                continue;
            if (member is WebSocketSession session)
                await session.LeaveCurrentRoomAsync(ct);
        }
    }
}
