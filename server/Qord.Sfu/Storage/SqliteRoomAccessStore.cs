using Dapper;

namespace Qord.Sfu.Storage;

/// <summary>Room-level role vocabulary (channel-permissions_20260923):
/// member is the implicit floor, moderator and admin are granted per room.
/// Account-level owner/admin always act as room admins (the fold in
/// SqliteRoomAccessStore.EffectiveRole).</summary>
public static class RoomAccess
{
    public const string Member = "member";
    public const string Moderator = "moderator";
    public const string Admin = "admin";

    public static readonly string[] ValidRoles = [Member, Moderator, Admin];

    public static int Rank(string role) => role switch
    {
        Admin => 2,
        Moderator => 1,
        Member => 0,
        _ => 0,
    };

    public static void Validate(string role)
    {
        if (!ValidRoles.Contains(role))
            throw new ArgumentException($"unknown room role '{role}'", nameof(role));
    }
}

/// <summary>A room's action thresholds — each action requires an effective
/// role at or above the minimum. Defaults are open.</summary>
public sealed record RoomSettings(string PostMin, string VoiceMin, long SlowmodeSeconds = 0);

/// <summary>One granted per-room role, with the account name for listings.</summary>
public sealed record RoomRoleRow(long UserId, string Name, string Discrim, string Role);

/// <summary>Per-channel permission persistence: action thresholds plus
/// per-room role grants. Unknown users/rooms read as plain members.</summary>
public interface IRoomAccessStore
{
    /// <summary>The room's thresholds; a room with no row is fully open.</summary>
    RoomSettings Settings(string room);

    void SetSettings(string room, string postMin, string voiceMin, long? slowmodeSeconds = null);

    /// <summary>The user's granted per-room role; 'member' when none.</summary>
    string RoomRole(string room, long userId);

    /// <summary>Grants a per-room role; 'member' removes the row (it is the
    /// implicit default, not a grant).</summary>
    void SetRoomRole(string room, long userId, string role);

    /// <summary>The role that actually governs this user in this room: the
    /// higher of the account-derived role and any per-room grant.</summary>
    string EffectiveRole(string room, long userId);

    /// <summary>Granted roles for a room, with account names, alphabetical.</summary>
    IReadOnlyList<RoomRoleRow> RoomRoles(string room);
}

/// <summary>Dapper-backed per-channel permissions: action thresholds plus
/// per-room role grants. Unknown users/rooms read as plain members.</summary>
public sealed class SqliteRoomAccessStore : IRoomAccessStore
{
    private readonly IDbConnectionFactory _db;

    public SqliteRoomAccessStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteRoomAccessStore(IDbConnectionFactory db) => _db = db;

    /// <summary>The room's thresholds; a room with no row is fully open.</summary>
    public RoomSettings Settings(string room)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault<RoomSettings>(
            "SELECT post_min AS PostMin, voice_min AS VoiceMin, slowmode_s AS SlowmodeSeconds FROM room_settings WHERE room = @room",
            new { room });
        return row ?? new RoomSettings(RoomAccess.Member, RoomAccess.Member);
    }

    public void SetSettings(string room, string postMin, string voiceMin, long? slowmodeSeconds = null)
    {
        RoomAccess.Validate(postMin);
        RoomAccess.Validate(voiceMin);
        using var connection = _db.Open();
        // slowmode_s is additive (moderation-core_20260929): absent from the
        // verb = keep the stored value, so old clients never reset it.
        var current = Settings(room);
        var slowmode = slowmodeSeconds ?? current.SlowmodeSeconds;
        connection.Execute(
            """
            INSERT INTO room_settings (room, post_min, voice_min, slowmode_s) VALUES (@room, @postMin, @voiceMin, @slowmode)
            ON CONFLICT(room) DO UPDATE SET post_min = @postMin, voice_min = @voiceMin, slowmode_s = @slowmode
            """,
            new { room, postMin, voiceMin, slowmode });
    }

    /// <summary>The user's granted per-room role; 'member' when none.</summary>
    public string RoomRole(string room, long userId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<string>(
            "SELECT role FROM room_roles WHERE room = @room AND user_id = @userId",
            new { room, userId }) ?? RoomAccess.Member;
    }

    /// <summary>Grants a per-room role; 'member' removes the row (it is the
    /// implicit default, not a grant).</summary>
    public void SetRoomRole(string room, long userId, string role)
    {
        RoomAccess.Validate(role);
        using var connection = _db.Open();
        if (role == RoomAccess.Member)
        {
            connection.Execute("DELETE FROM room_roles WHERE room = @room AND user_id = @userId",
                new { room, userId });
            return;
        }
        connection.Execute(
            """
            INSERT INTO room_roles (room, user_id, role) VALUES (@room, @userId, @role)
            ON CONFLICT(room, user_id) DO UPDATE SET role = @role
            """,
            new { room, userId, role });
    }

    /// <summary>The role that actually governs this user in this room: the
    /// higher of the account-derived role (account owner/admin ⇒ room
    /// admin) and any per-room grant. Unknown users are plain members.</summary>
    public string EffectiveRole(string room, long userId)
    {
        using var connection = _db.Open();
        var accountRole = connection.QuerySingleOrDefault<string>(
            "SELECT role FROM users WHERE id = @userId", new { userId });
        var fromAccount = accountRole is UserRoles.Owner or UserRoles.Admin
            ? RoomAccess.Admin
            : RoomAccess.Member;
        var fromRoom = connection.QuerySingleOrDefault<string>(
            "SELECT role FROM room_roles WHERE room = @room AND user_id = @userId",
            new { room, userId }) ?? RoomAccess.Member;
        return RoomAccess.Rank(fromRoom) > RoomAccess.Rank(fromAccount) ? fromRoom : fromAccount;
    }

    /// <summary>Granted roles for a room, with account names, alphabetical.</summary>
    public IReadOnlyList<RoomRoleRow> RoomRoles(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RoomRoleRow>(
            """
            SELECT r.user_id AS UserId, u.name AS Name, u.discrim AS Discrim, r.role AS Role
            FROM room_roles r JOIN users u ON u.id = r.user_id
            WHERE r.room = @room ORDER BY u.name
            """,
            new { room }).ToList();
    }
}
