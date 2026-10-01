using Dapper;
using Npgsql;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>Postgres-backed bot account store.</summary>
public sealed class PgBotStore : IBotStore
{
    private const string SelectBot =
        """
        SELECT u.id AS "Id", u.name AS "Name", u.discrim AS "Discriminator",
               b.room AS "Room", b.created_ms AS "CreatedMs", b.revoked AS "Revoked"
        FROM bots b JOIN users u ON u.id = b.user_id
        """;

    private readonly IDbConnectionFactory _db;
    private readonly IUserStore _users;

    public PgBotStore(IDbConnectionFactory db)
    {
        _db = db;
        _users = new PgUserStore(db);
    }

    public (QordUser User, string Token) Mint(string name, string room)
    {
        var user = _users.Create(name, UserRoles.Bot);
        var token = TokenSecrets.NewToken("bot");
        using var connection = _db.Open();
        try
        {
            connection.Execute(
                "INSERT INTO bots (user_id, room, token_hash, created_ms) VALUES (@userId, @room, @hash, @createdMs)",
                new { userId = user.Id, room, hash = TokenSecrets.Sha256Hex(token), createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        _users.AddMembership(user.Id, room);
        return (user, token);
    }

    public QordUser? Resolve(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            """
            SELECT u.id AS "Id", u.name AS "Name", u.discrim AS "Discriminator",
                   u.role AS "Role", u.email AS "Email", u.created_ms AS "CreatedMs"
            FROM bots b JOIN users u ON u.id = b.user_id
            WHERE b.token_hash = @hash AND b.revoked = 0
            """,
            new { hash = TokenSecrets.Sha256Hex(token) });
    }

    public IReadOnlyList<BotInfo> List()
    {
        using var connection = _db.Open();
        return connection.Query<BotInfo>($"{SelectBot} ORDER BY b.id").ToList();
    }

    public bool Revoke(long id)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE bots SET revoked = 1 WHERE user_id = @id AND revoked = 0",
            new { id }) > 0;
    }
}

/// <summary>Postgres-backed moderation store (lazy expiry at lookup, like
/// SQLite — everything DB-backed so clustering inherits it for free).</summary>
public sealed class PgModStore : IModStore
{
    private const string SelectAction =
        """
        SELECT id AS "Id", room AS "Room", user_id AS "UserId", kind AS "Kind",
               expires_ms AS "ExpiresMs", reason AS "Reason",
               created_by AS "CreatedBy", created_ms AS "CreatedMs"
        FROM mod_actions
        """;

    private readonly IDbConnectionFactory _db;

    public PgModStore(IDbConnectionFactory db) => _db = db;

    public ModAction Add(string room, long userId, string kind, long? expiresMs, string? reason, string? createdBy)
    {
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO mod_actions (room, user_id, kind, expires_ms, reason, created_by, created_ms)
            VALUES (@room, @userId, @kind, @expiresMs, @reason, @createdBy, @createdMs)
            RETURNING id
            """,
            new
            {
                room,
                userId,
                kind,
                expiresMs,
                reason,
                createdBy,
                createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            });
        return connection.QuerySingle<ModAction>($"{SelectAction} WHERE id = @id", new { id });
    }

    public ModAction? ActiveLookup(string room, long userId, string kind, long nowMs)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<ModAction>(
            $"{SelectAction} WHERE room = @room AND user_id = @userId AND kind = @kind"
            + " AND (expires_ms IS NULL OR expires_ms > @nowMs)"
            + " ORDER BY id DESC LIMIT 1",
            new { room, userId, kind, nowMs });
    }

    public IReadOnlyList<ModAction> ListActive(string room, string kind, long nowMs)
    {
        using var connection = _db.Open();
        return connection.Query<ModAction>(
            $"{SelectAction} WHERE room = @room AND kind = @kind"
            + " AND (expires_ms IS NULL OR expires_ms > @nowMs)"
            + " ORDER BY id DESC",
            new { room, kind, nowMs }).AsList();
    }

    public bool Remove(string room, long userId, string kind)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM mod_actions WHERE room = @room AND user_id = @userId AND kind = @kind",
            new { room, userId, kind }) > 0;
    }

    public int SweepExpired(long nowMs)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM mod_actions WHERE expires_ms IS NOT NULL AND expires_ms <= @nowMs",
            new { nowMs });
    }
}

/// <summary>Postgres-backed per-channel permissions.</summary>
public sealed class PgRoomAccessStore : IRoomAccessStore
{
    private readonly IDbConnectionFactory _db;

    public PgRoomAccessStore(IDbConnectionFactory db) => _db = db;

    public RoomSettings Settings(string room)
    {
        using var connection = _db.Open();
        var row = connection.QuerySingleOrDefault<RoomSettings>(
            """
            SELECT post_min AS "PostMin", voice_min AS "VoiceMin", slowmode_s AS "SlowmodeSeconds" FROM room_settings WHERE room = @room
            """,
            new { room });
        return row ?? new RoomSettings(RoomAccess.Member, RoomAccess.Member);
    }

    public void SetSettings(string room, string postMin, string voiceMin, long? slowmodeSeconds = null)
    {
        RoomAccess.Validate(postMin);
        RoomAccess.Validate(voiceMin);
        using var connection = _db.Open();
        var current = Settings(room);
        var slowmode = slowmodeSeconds ?? current.SlowmodeSeconds;
        connection.Execute(
            """
            INSERT INTO room_settings (room, post_min, voice_min, slowmode_s) VALUES (@room, @postMin, @voiceMin, @slowmode)
            ON CONFLICT (room) DO UPDATE SET post_min = @postMin, voice_min = @voiceMin, slowmode_s = @slowmode
            """,
            new { room, postMin, voiceMin, slowmode });
    }

    public string RoomRole(string room, long userId)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<string>(
            "SELECT role FROM room_roles WHERE room = @room AND user_id = @userId",
            new { room, userId }) ?? RoomAccess.Member;
    }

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
            ON CONFLICT (room, user_id) DO UPDATE SET role = @role
            """,
            new { room, userId, role });
    }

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

    public IReadOnlyList<RoomRoleRow> RoomRoles(string room)
    {
        using var connection = _db.Open();
        return connection.Query<RoomRoleRow>(
            """
            SELECT r.user_id AS "UserId", u.name AS "Name", u.discrim AS "Discrim", r.role AS "Role"
            FROM room_roles r JOIN users u ON u.id = r.user_id
            WHERE r.room = @room ORDER BY u.name
            """,
            new { room }).ToList();
    }
}

/// <summary>Postgres-backed edit store (EDL JSON verbatim).</summary>
public sealed class PgEditStore : IEditStore
{
    private const string SelectEdit =
        """
        SELECT id AS "Id", room AS "Room", user_id AS "UserId", title AS "Title",
               edl AS "Edl", created_ms AS "CreatedMs", updated_ms AS "UpdatedMs",
               share AS "Share"
        FROM edits
        """;

    private readonly IDbConnectionFactory _db;

    public PgEditStore(IDbConnectionFactory db) => _db = db;

    public EditRow Create(string room, long userId, string title, string edl)
    {
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        using var connection = _db.Open();
        var id = connection.QuerySingle<long>(
            """
            INSERT INTO edits (room, user_id, title, edl, created_ms, updated_ms)
            VALUES (@room, @userId, @title, @edl, @nowMs, @nowMs)
            RETURNING id
            """,
            new { room, userId, title, edl, nowMs });
        return new EditRow(id, room, userId, title, edl, nowMs, nowMs);
    }

    public IReadOnlyList<EditRow> List(string room)
    {
        using var connection = _db.Open();
        return connection.Query<EditRow>($"{SelectEdit} WHERE room = @room ORDER BY id DESC", new { room }).ToList();
    }

    public EditRow? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<EditRow>($"{SelectEdit} WHERE id = @id", new { id });
    }

    public bool Update(long id, string edl, string? title = null)
    {
        using var connection = _db.Open();
        return title is null
            ? connection.Execute(
                "UPDATE edits SET edl = @edl, updated_ms = @nowMs WHERE id = @id",
                new { edl, id, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }) > 0
            : connection.Execute(
                "UPDATE edits SET edl = @edl, title = @title, updated_ms = @nowMs WHERE id = @id",
                new { edl, title, id, nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }) > 0;
    }

    public bool Delete(long id)
    {
        using var connection = _db.Open();
        return connection.Execute("DELETE FROM edits WHERE id = @id", new { id }) > 0;
    }

    /// <summary>Sets the edit's public share id; false when the edit
    /// vanished. A duplicate share id throws the neutral storage conflict —
    /// the endpoint remints. See SqliteEditStore.SetShare for the MySQL
    /// affected-count note (same read-first flow protects it here).</summary>
    public bool SetShare(long id, string share)
    {
        using var connection = _db.Open();
        try
        {
            return connection.Execute(
                "UPDATE edits SET share = @share WHERE id = @id",
                new { share, id }) > 0;
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
    }

    /// <summary>Looks an edit up by its public share id, or null.</summary>
    public EditRow? FindByShare(string share)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<EditRow>($"{SelectEdit} WHERE share = @share", new { share });
    }
}
