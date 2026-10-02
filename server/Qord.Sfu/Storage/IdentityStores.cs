using System.Security.Cryptography;
using System.Text;
using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>Role names on the user row. Admin power is invite management only
/// (users-invites_20260922 spec §5); the owner is the bootstrap account. `bot`
/// marks an admin-minted machine account (bot-api_20260924) — never an admin.
/// `moderator` (moderation-core_20260929) is the account-level moderation
/// role between member and admin: it admits the moderation verbs (KICK/BAN/
/// MUTE/MSGDEL/BANLIST) but never the admin-only set.</summary>
public static class UserRoles
{
    public const string Owner = "owner";
    public const string Admin = "admin";
    public const string Moderator = "moderator";
    public const string Member = "member";
    public const string Bot = "bot";

    /// <summary>True when <paramref name="role"/> may run admin verbs.</summary>
    public static bool IsAdmin(string role) => role is Owner or Admin;

    /// <summary>True when <paramref name="role"/> may run moderation verbs
    /// (owner/admin fold up; the dedicated moderator role; bots never).</summary>
    public static bool IsModerationAdmin(string role) => role is Owner or Admin or Moderator;

    /// <summary>Roles ROLE_SET may grant (moderation-core_20260929): the
    /// bootstrap owner is never a grant target (ownership is the bootstrap
    /// account) and bots are minted, not promoted.</summary>
    public static bool IsGrantable(string role) => role is Admin or Moderator or Member;
}

/// <summary>Token minting and at-rest hashing shared by the identity stores.
/// Tokens are a `prefix_` plus 64 crypto-random hex chars; session and
/// bootstrap tokens are only ever stored hashed (spec NFR).</summary>
internal static class TokenSecrets
{
    public static string NewToken(string prefix)
    {
        return $"{prefix}_{RandomNumberGenerator.GetHexString(32)}";
    }

    public static string Sha256Hex(string value)
    {
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    }
}

/// <summary>An account row: the (name, discriminator) pair is the identity
/// rendered as name#1234.</summary>
public sealed record QordUser(long Id, string Name, string Discriminator, string Role, string? Email, long CreatedMs);

/// <summary>Account persistence (storage-providers_20260929 extracted the
/// seam; the SQLite store is the default implementation).</summary>
public interface IUserStore
{
    /// <summary>Creates an account, auto-assigning a discriminator; a taken
    /// (name, discriminator) pair surfaces as StorageConflictException on
    /// the pre-check/insert race.</summary>
    QordUser Create(string name, string role, string? email = null, string? preferredDiscriminator = null);

    /// <summary>Grants standing membership in a room (idempotent).</summary>
    void AddMembership(long userId, string room);

    /// <summary>True when the account holds standing membership in the room.</summary>
    bool IsMember(long userId, string room);

    /// <summary>Removes standing membership (KICK/BAN); true when a row existed.</summary>
    bool RemoveMembership(long userId, string room);

    QordUser? Find(long id);

    QordUser? FindByName(string name, string discriminator);

    /// <summary>Looks an account up by its email address (OIDC linking:
    /// only verified provider emails reach this lookup); exact match.</summary>
    QordUser? FindByEmail(string? email);

    /// <summary>Replaces an account's role. Callers own the permission +
    /// self-change checks; unknown ids throw.</summary>
    void SetRole(long userId, string role);

    /// <summary>Sets the account-wide disable flag
    /// (moderation-completion_20260930): all entry seams read it fresh.
    /// History/messages are untouched.</summary>
    void SetDisabled(long userId, bool disabled);

    /// <summary>The account-wide disable flag, read fresh per seam.</summary>
    bool IsDisabled(long userId);
}

/// <summary>Dapper-backed account store.</summary>
public sealed class SqliteUserStore : IUserStore
{
    private const string SelectUser =
        """
        SELECT id AS Id, name AS Name, discrim AS Discriminator, role AS Role,
               email AS Email, created_ms AS CreatedMs
        FROM users
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteUserStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteUserStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Creates an account, auto-assigning a 4-digit discriminator
    /// unique for <paramref name="name"/> (the rerollable half of name#1234).
    /// A <paramref name="preferredDiscriminator"/> is honored when free;
    /// taken pairs reject with a UNIQUE violation (pre-check at the call
    /// site for a friendly ERR).</summary>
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
                VALUES (@name, @discrim, @role, @email, @createdMs);
                SELECT last_insert_rowid()
                """,
                new { name, discrim, role, email, createdMs });
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            // UNIQUE(name, discrim): a concurrent create won the pair between
            // the pre-check and the insert (the CLAIM race).
            throw StorageConflicts.Conflict(e);
        }
        return new QordUser(id, name, discrim, role, email, createdMs);
    }

    /// <summary>Grants <paramref name="userId"/> standing membership in a
    /// room (idempotent); consuming an invite is what grants it.</summary>
    public void AddMembership(long userId, string room)
    {
        using var connection = _db.Open();
        connection.Execute(
            "INSERT OR IGNORE INTO room_members (user_id, room, created_ms) VALUES (@userId, @room, @createdMs)",
            new { userId, room, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
    }

    /// <summary>True when the account holds standing membership in the room.</summary>
    public bool IsMember(long userId, string room)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT user_id FROM room_members WHERE user_id = @userId AND room = @room",
            new { userId, room }) is not null;
    }

    /// <summary>Removes standing membership (moderation-core_20260929 KICK/
    /// BAN); true when a row existed.</summary>
    public bool RemoveMembership(long userId, string room)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "DELETE FROM room_members WHERE user_id = @userId AND room = @room",
            new { userId, room }) > 0;
    }

    /// <summary>Looks an account up by id.</summary>
    public QordUser? Find(long id)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>($"{SelectUser} WHERE id = @id", new { id });
    }

    /// <summary>Looks an account up by its (name, discriminator) pair.</summary>
    public QordUser? FindByName(string name, string discriminator)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            $"{SelectUser} WHERE name = @name AND discrim = @discriminator",
            new { name, discriminator });
    }

    /// <summary>Looks an account up by its email address (OIDC linking:
    /// only verified provider emails reach this lookup); exact match.</summary>
    public QordUser? FindByEmail(string? email)
    {
        if (string.IsNullOrWhiteSpace(email))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordUser>(
            $"{SelectUser} WHERE email = @email", new { email });
    }

    /// <summary>Replaces an account's role (moderation-core_20260929
    /// ROLE_SET): the only role-grant mechanism in the codebase. Callers
    /// own the permission + self-change checks; unknown ids throw.</summary>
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

/// <summary>Session token persistence: raw tokens live only client-side,
/// the DB keeps their SHA-256.</summary>
public interface ISessionStore
{
    /// <summary>Issues a session token for the user and returns its raw
    /// form (shown once, stored only as a hash).</summary>
    string Issue(long userId);

    /// <summary>Resolves a raw session token to its user id, or null when
    /// unknown or revoked.</summary>
    long? Resolve(string token);

    /// <summary>Revokes one session; true when the token existed and was live.</summary>
    bool Revoke(string token);

    /// <summary>Revokes EVERY session of one account (account disable,
    /// moderation-completion_20260930); returns the count.</summary>
    long RevokeAllFor(long userId);
}

/// <summary>Dapper-backed session store. A user holds one session per device;
/// raw tokens live only client-side, the DB keeps their SHA-256.</summary>
public sealed class SqliteSessionStore : ISessionStore
{
    private readonly IDbConnectionFactory _db;

    public SqliteSessionStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteSessionStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Issues a session token for <paramref name="userId"/> and
    /// returns its raw form (shown once, stored only as a hash).</summary>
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
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            // UNIQUE(token_hash): a 256-bit collision cannot happen by
            // accident; surfaced for contract uniformity.
            throw StorageConflicts.Conflict(e);
        }
        return token;
    }

    /// <summary>Resolves a raw session token to its user id, or null when
    /// unknown or revoked.</summary>
    public long? Resolve(string token)
    {
        if (string.IsNullOrWhiteSpace(token))
            return null;
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<long?>(
            "SELECT user_id FROM sessions WHERE token_hash = @hash AND revoked = 0",
            new { hash = TokenSecrets.Sha256Hex(token) });
    }

    /// <summary>Revokes one session; true when the token existed and was live.</summary>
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

/// <summary>An invite row for the admin list. `MaxUses < 0` marks a migrated
/// legacy room token: unlimited use, no expiry.</summary>
public sealed record InviteInfo(string Token, string Room, long MaxUses, long Uses, long? ExpiresMs, string? CreatedBy, long Revoked)
{
    /// <summary>True once an admin revoked the invite.</summary>
    public bool IsRevoked => Revoked != 0;
};

/// <summary>Invite persistence: mint, list, revoke, and the atomic
/// claim-time burn. Legacy `tok_` rows are folded in by the schema migration.</summary>
public interface IInviteStore
{
    /// <summary>Mints an invite granting access to the room; maxUses below
    /// zero means unlimited.</summary>
    string Mint(string room, int maxUses, long? expiresMs = null, string? createdBy = null);

    /// <summary>Lists all invites, newest first (admin panel source).</summary>
    IReadOnlyList<InviteInfo> List();

    /// <summary>Revokes an invite; true when it existed and was live.</summary>
    bool Revoke(string token);

    /// <summary>Validates and burns one use in a single statement; true when
    /// a use was consumed.</summary>
    bool TryConsume(string token, string room, long nowMs);
}

/// <summary>Dapper-backed invite store: mint, list, revoke, and the atomic
/// claim-time burn. Legacy `tok_` rows are folded in by the schema migration.</summary>
public sealed class SqliteInviteStore : IInviteStore
{
    private const string SelectInvite =
        """
        SELECT token AS Token, room AS Room, max_uses AS MaxUses, uses AS Uses,
               expires_ms AS ExpiresMs, created_by AS CreatedBy, revoked AS Revoked
        FROM invites
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteInviteStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteInviteStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Mints an invite granting access to <paramref name="room"/>;
    /// <paramref name="maxUses"/> below zero means unlimited.</summary>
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

    /// <summary>Lists all invites, newest first (admin panel source).</summary>
    public IReadOnlyList<InviteInfo> List()
    {
        using var connection = _db.Open();
        return connection.Query<InviteInfo>($"{SelectInvite} ORDER BY created_ms DESC, token").ToList();
    }

    /// <summary>Revokes an invite; true when it existed and was live.</summary>
    public bool Revoke(string token)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE invites SET revoked = 1 WHERE token = @token AND revoked = 0", new { token }) > 0;
    }

    /// <summary>Validates and burns one use in a single statement: rejects
    /// unknown, revoked, exhausted, and expired invites, wrong rooms too.
    /// Returns true when a use was consumed.</summary>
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

/// <summary>One-shot owner bootstrap token persistence: issued once on a
/// fresh database, redeemed once, stored hashed.</summary>
public interface IBootstrapStore
{
    /// <summary>Returns the plaintext bootstrap token exactly once, when
    /// creating it on a fresh database; null whenever a row already exists
    /// (issued before, or redeemed — the plaintext is never recoverable).</summary>
    string? EnsureBootstrapToken();

    /// <summary>Burns the bootstrap token; true on the first valid redemption.</summary>
    bool TryRedeem(string token);

    /// <summary>True exactly when the bootstrap token is still redeemable —
    /// a fresh installation awaiting its owner (fresh-install-setup_20261001:
    /// the /auth/methods hasOwner signal). A redeemed row or no row at all
    /// (pre-bootstrap/legacy databases) is a normal running server.</summary>
    bool IsClaimable();
}

/// <summary>One-shot owner bootstrap token (users-invites_20260922 spec §6):
/// issued once on a fresh database, redeemed once, stored hashed.</summary>
public sealed class SqliteBootstrapStore : IBootstrapStore
{
    private readonly IDbConnectionFactory _db;

    public SqliteBootstrapStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteBootstrapStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Returns the plaintext bootstrap token exactly once, when
    /// creating it on a fresh database; null whenever a row already exists
    /// (issued before, or redeemed — the plaintext is never recoverable).</summary>
    public string? EnsureBootstrapToken()
    {
        var token = TokenSecrets.NewToken("boot");
        var hash = TokenSecrets.Sha256Hex(token);
        using var connection = _db.Open();
        connection.Execute(
            "INSERT OR IGNORE INTO bootstrap (id, token_hash, created_ms) VALUES (1, @hash, @createdMs)",
            new { hash, createdMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
        // Lost a race (row pre-existed): our candidate is not the stored one.
        var stored = connection.QuerySingleOrDefault<string>("SELECT token_hash FROM bootstrap WHERE id = 1");
        return stored == hash ? token : null;
    }

    /// <summary>Burns the bootstrap token; true on the first valid redemption.</summary>
    public bool TryRedeem(string token)
    {
        using var connection = _db.Open();
        return connection.Execute(
            "UPDATE bootstrap SET token_hash = NULL WHERE id = 1 AND token_hash = @hash",
            new { hash = TokenSecrets.Sha256Hex(token) }) > 0;
    }

    /// <summary>True exactly when the bootstrap token is still redeemable.</summary>
    public bool IsClaimable()
    {
        using var connection = _db.Open();
        return connection.ExecuteScalar<long>(
            "SELECT COUNT(*) FROM bootstrap WHERE id = 1 AND token_hash IS NOT NULL") > 0;
    }
}

/// <summary>An external provider identity linked to an account
/// (oidc-signup_20260922): (provider, provider_uid) is the unique pair.</summary>
public sealed record QordIdentity(long Id, string Provider, string ProviderUid, string? Email, long UserId, long CreatedMs);

/// <summary>External provider identity links: (provider, provider_uid) is
/// the unique pair; each resolves to at most one account.</summary>
public interface IIdentityLinkStore
{
    /// <summary>Links a provider identity to an account. The UNIQUE
    /// (provider, provider_uid) constraint surfaces as
    /// StorageConflictException on a resolve/link race — call sites resolve
    /// first and treat the violation as already-linked.</summary>
    QordIdentity Link(string provider, string providerUid, string? email, long userId);

    /// <summary>Resolves a provider identity to its row, or null when that
    /// provider uid has never signed in.</summary>
    QordIdentity? Resolve(string provider, string providerUid);
}

/// <summary>Dapper-backed provider-identity store. An account may hold
/// several links (multiple providers, or several uids at one provider);
/// each (provider, provider_uid) pair resolves to at most one account.</summary>
public sealed class SqliteIdentityStore : IIdentityLinkStore
{
    private const string SelectIdentity =
        """
        SELECT id AS Id, provider AS Provider, provider_uid AS ProviderUid,
               email AS Email, user_id AS UserId, created_ms AS CreatedMs
        FROM identities
        """;

    private readonly IDbConnectionFactory _db;

    public SqliteIdentityStore(string dbPath) : this(new QordDb(dbPath))
    {
    }

    public SqliteIdentityStore(IDbConnectionFactory db) => _db = db;

    /// <summary>Links a provider identity to an account. The UNIQUE
    /// (provider, provider_uid) constraint surfaces as
    /// StorageConflictException on a resolve/link race — call sites resolve
    /// first and treat the violation as already-linked.</summary>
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
                VALUES (@provider, @providerUid, @email, @userId, @createdMs);
                SELECT last_insert_rowid()
                """,
                new { provider, providerUid, email, userId, createdMs });
        }
        catch (SqliteException e) when (StorageConflicts.IsUniqueConstraint(e))
        {
            throw StorageConflicts.Conflict(e);
        }
        return new QordIdentity(id, provider, providerUid, email, userId, createdMs);
    }

    /// <summary>Resolves a provider identity to its row, or null when that
    /// provider uid has never signed in.</summary>
    public QordIdentity? Resolve(string provider, string providerUid)
    {
        using var connection = _db.Open();
        return connection.QuerySingleOrDefault<QordIdentity>(
            $"{SelectIdentity} WHERE provider = @provider AND provider_uid = @providerUid",
            new { provider, providerUid });
    }
}

/// <summary>The identity store family sharing one database, composed once
/// and threaded through SfuApp into every session (storage-providers_20260929
/// made the members provider-neutral interfaces).</summary>
public interface IIdentityStores
{
    IUserStore Users { get; }
    ISessionStore Sessions { get; }
    IInviteStore Invites { get; }
    IBootstrapStore Bootstrap { get; }
    IIdentityLinkStore Identities { get; }
    IBotStore Bots { get; }
    IModStore Mods { get; }
}

/// <summary>The identity stores sharing one SQLite file, composed once and
/// threaded through SfuApp into every session.</summary>
public sealed class IdentityStores : IIdentityStores
{
    public IUserStore Users { get; }
    public ISessionStore Sessions { get; }
    public IInviteStore Invites { get; }
    public IBootstrapStore Bootstrap { get; }
    public IIdentityLinkStore Identities { get; }
    public IBotStore Bots { get; }
    public IModStore Mods { get; }

    public IdentityStores(string dbPath)
        : this(new QordDb(dbPath))
    {
    }

    public IdentityStores(IDbConnectionFactory db)
        : this(new SqliteUserStore(db), new SqliteSessionStore(db),
              new SqliteInviteStore(db), new SqliteBootstrapStore(db),
              new SqliteIdentityStore(db), new SqliteBotStore(db),
              new SqliteModStore(db))
    {
    }

    public IdentityStores(IUserStore users, ISessionStore sessions,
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
