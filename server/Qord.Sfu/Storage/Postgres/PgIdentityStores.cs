using System.Security.Cryptography;
using System.Text;
using Dapper;
using Npgsql;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

// Postgres store family (storage-providers_20260929 Phase 3) — behavioral
// parity with the SQLite family: same interfaces, same conflict semantics
// (UNIQUE races surface as StorageConflictException), ids via RETURNING,
// idempotency via ON CONFLICT. Declared FKs are omitted (SQLite never
// enforced them; the reaction cascades ship as triggers in PgDb).

/// <summary>Postgres-backed account store.</summary>
public sealed class PgUserStore : IUserStore
{
    private const string SelectUser =
        """
        SELECT id AS "Id", name AS "Name", discrim AS "Discriminator", role AS "Role",
               email AS "Email", created_ms AS "CreatedMs"
        FROM users
        """;

    private readonly IDbConnectionFactory _db;

    public PgUserStore(IDbConnectionFactory db) => _db = db;

    public QordUser Create(string name, string role, string? email = null, string? preferredDiscriminator = null)
    {
        using var connection = _db.Open();
        var taken = connection.Query<string>(
            "SELECT discrim FROM users WHERE name = @name", new { name }).ToHashSet();
        string discrim;
        if (preferredDiscriminator is not null && taken.Add(preferredDiscriminator))
        {
            discrim = preferredDiscriminator;
        }
        else
        {
            do
            {
                discrim = RandomNumberGenerator.GetInt32(1, 10000).ToString("D4");
            } while (!taken.Add(discrim));
        }

        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long id;
        try
        {
            id = connection.QuerySingle<long>(
                """
                INSERT INTO users (name, discrim, role, email, created_ms)
                VALUES (@name, @discrim, @role, @email, @createdMs)
                RETURNING id
                """,
                new { name, discrim, role, email, createdMs });
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return new QordUser(id, name, discrim, role, email, createdMs);
    }

    public void AddMembership(long userId, string room)
    {
        using var connection = _db.Open();
        connection.Execute(
            "INSERT INTO room_members (user_id, room, created_ms) VALUES (@userId, @room, @createdMs) ON CONFLICT DO NOTHING",
            new { userId, room, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
    }

    public bool IsMember(long userId, string room)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT user_id FROM room_members WHERE user_id = @userId AND room = @room",
            new { userId, room }) is not null;
    }

    public bool RemoveMembership(long userId, string room)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM room_members WHERE user_id = @userId AND room = @room",
            new { userId, room }) > 0;
    }

    public QordUser? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>($"{SelectUser} WHERE id = @id", new { id });
    }

    public QordUser? FindByName(string name, string discriminator)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            $"{SelectUser} WHERE name = @name AND discrim = @discriminator",
            new { name, discriminator });
    }

    public QordUser? FindByEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            $"{SelectUser} WHERE email = @email", new { email });
    }

    public void SetRole(long userId, string role)
    {
        using var connection = _db.Open();
        if (connection.Execute("UPDATE users SET role = @role WHERE id = @userId",
                new { role, userId }) == 0)
            throw new InvalidOperationException("no such user");
    }

    public void SetDisabled(long userId, bool disabled)
    {
        using var connection = _db.Open();
        if (connection.Execute("UPDATE users SET disabled = @disabled WHERE id = @userId",
                new { userId, disabled = disabled ? 1L : 0L }) == 0)
            throw new InvalidOperationException("no such user");
    }

    public bool IsDisabled(long userId)
    {
        using var connection = _db.Open();
        return connection.ExecuteScalar<long>(
            "SELECT disabled FROM users WHERE id = @userId", new { userId }) != 0;
    }
}

/// <summary>Postgres-backed session store (SHA-256 at rest, like SQLite).</summary>
public sealed class PgSessionStore : ISessionStore
{
    private readonly IDbConnectionFactory _db;

    public PgSessionStore(IDbConnectionFactory db) => _db = db;

    public string Issue(long userId)
    {
        var token = TokenSecrets.NewToken("ses");
        using var connection = _db.Open();
        try
        {
            connection.Execute(
                "INSERT INTO sessions (user_id, token_hash, created_ms) VALUES (@userId, @hash, @createdMs)",
                new { userId, hash = TokenSecrets.Sha256Hex(token), createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return token;
    }

    public long? Resolve(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT user_id FROM sessions WHERE token_hash = @hash AND revoked = 0",
            new { hash = TokenSecrets.Sha256Hex(token) });
    }

    public bool Revoke(string token)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE sessions SET revoked = 1 WHERE token_hash = @hash AND revoked = 0",
            new { hash = TokenSecrets.Sha256Hex(token) }) > 0;
    }

    public long RevokeAllFor(long userId)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE sessions SET revoked = 1 WHERE user_id = @userId AND revoked = 0",
            new { userId });
    }
}

/// <summary>Postgres-backed invite store.</summary>
public sealed class PgInviteStore : IInviteStore
{
    private const string SelectInvite =
        """
        SELECT token AS "Token", room AS "Room", max_uses AS "MaxUses", uses AS "Uses",
               expires_ms AS "ExpiresMs", created_by AS "CreatedBy", revoked AS "Revoked"
        FROM invites
        """;

    private readonly IDbConnectionFactory _db;

    public PgInviteStore(IDbConnectionFactory db) => _db = db;

    public string Mint(string room, int maxUses, long? expiresMs = null, string? createdBy = null)
    {
        var token = TokenSecrets.NewToken("inv");
        using var connection = _db.Open();
        connection.Execute(
            """
            INSERT INTO invites (token, room, max_uses, uses, expires_ms, created_by, created_ms)
            VALUES (@token, @room, @maxUses, 0, @expiresMs, @createdBy, @createdMs)
            """,
            new { token, room, maxUses, expiresMs, createdBy, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        return token;
    }

    public IReadOnlyList<InviteInfo> List()
    {
        using var connection = _db.Open();
        return connection.Query<InviteInfo>($"{SelectInvite} ORDER BY created_ms DESC, token").ToList();
    }

    public bool Revoke(string token)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE invites SET revoked = 1 WHERE token = @token AND revoked = 0", new { token }) > 0;
    }

    public bool TryConsume(string token, string room, long nowMs)
    {
        using var connection = _db.Open();
        return connection.Execute(
            """
            UPDATE invites SET uses = uses + 1
            WHERE token = @token AND room = @room AND revoked = 0
              AND (max_uses < 0 OR uses < max_uses)
              AND (expires_ms IS NULL OR expires_ms > @nowMs)
            """,
            new { token, room, nowMs }) > 0;
    }
}

/// <summary>Postgres-backed bootstrap store.</summary>
public sealed class PgBootstrapStore : IBootstrapStore
{
    private readonly IDbConnectionFactory _db;

    public PgBootstrapStore(IDbConnectionFactory db) => _db = db;

    public string? EnsureBootstrapToken()
    {
        var token = TokenSecrets.NewToken("boot");
        var hash = TokenSecrets.Sha256Hex(token);
        using var connection = _db.Open();
        connection.Execute(
            "INSERT INTO bootstrap (id, token_hash, created_ms) VALUES (1, @hash, @createdMs) ON CONFLICT DO NOTHING",
            new { hash, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        var stored = connection.QuerySingleOrDefault<string>("SELECT token_hash FROM bootstrap WHERE id = 1");
        return stored == hash ? token : null;
    }

    public bool TryRedeem(string token)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE bootstrap SET token_hash = NULL WHERE id = 1 AND token_hash = @hash",
            new { hash = TokenSecrets.Sha256Hex(token) }) > 0;
    }

    public bool IsClaimable()
    {
        using var connection = _db.Open();
        return connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM bootstrap WHERE id = 1 AND token_hash IS NOT NULL") > 0;
    }
}

/// <summary>Postgres-backed provider-identity store.</summary>
public sealed class PgIdentityStore : IIdentityLinkStore
{
    private const string SelectIdentity =
        """
        SELECT id AS "Id", provider AS "Provider", provider_uid AS "ProviderUid",
               email AS "Email", user_id AS "UserId", created_ms AS "CreatedMs"
        FROM identities
        """;

    private readonly IDbConnectionFactory _db;

    public PgIdentityStore(IDbConnectionFactory db) => _db = db;

    public QordIdentity Link(string provider, string providerUid, string? email, long userId)
    {
        using var connection = _db.Open();
        var createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long id;
        try
        {
            id = connection.QuerySingle<long>(
                """
                INSERT INTO identities (provider, provider_uid, email, user_id, created_ms)
                VALUES (@provider, @providerUid, @email, @userId, @createdMs)
                RETURNING id
                """,
                new { provider, providerUid, email, userId, createdMs });
        }
        catch (PostgresException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return new QordIdentity(id, provider, providerUid, email, userId, createdMs);
    }

    public QordIdentity? Resolve(string provider, string providerUid)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordIdentity>(
            $"{SelectIdentity} WHERE provider = @provider AND provider_uid = @providerUid",
            new { provider, providerUid });
    }
}

/// <summary>The Postgres identity store family over one shared factory.</summary>
public sealed class PgIdentityStores : IIdentityStores
{
    public IUserStore Users { get; }
    public ISessionStore Sessions { get; }
    public IInviteStore Invites { get; }
    public IBootstrapStore Bootstrap { get; }
    public IIdentityLinkStore Identities { get; }
    public IBotStore Bots { get; }
    public IModStore Mods { get; }

    public PgIdentityStores(IDbConnectionFactory db)
        : this(new PgUserStore(db), new PgSessionStore(db),
              new PgInviteStore(db), new PgBootstrapStore(db),
              new PgIdentityStore(db), new PgBotStore(db),
              new PgModStore(db))
    {
    }

    public PgIdentityStores(IUserStore users, ISessionStore sessions,
        IInviteStore invites, IBootstrapStore bootstrap,
        IIdentityLinkStore identities, IBotStore bots, IModStore mods)
    {
        Users = users;
        Sessions = sessions;
        Invites = invites;
        Bootstrap = bootstrap;
        Identities = identities;
        Bots = bots;
        Mods = mods;
    }
}
