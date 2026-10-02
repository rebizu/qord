using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Auth;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Identity core (users-invites_20260922): accounts, sessions, invites and the
// bootstrap token, all SQLite + Dapper. Tests run against real database files
// so reopen-proves-persistence, matching SqliteStoreTests conventions.
public class SqliteUserStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-users-{Guid.NewGuid():N}.db");

    [Fact]
    public void CreateAssignsDiscriminatorAndRoundTrips()
    {
        var store = new SqliteUserStore(_dbPath);
        var user = store.Create("rene", UserRoles.Member);

        Assert.Matches("^[0-9]{4}$", user.Discriminator);
        Assert.NotEqual("0000", user.Discriminator);
        Assert.Equal(UserRoles.Member, user.Role);
        Assert.Null(user.Email);

        var found = store.Find(user.Id);
        Assert.NotNull(found);
        Assert.Equal("rene", found.Name);
        Assert.Equal(user.Discriminator, found.Discriminator);
    }

    [Fact]
    public void SameNameUsersGetDifferentDiscriminators()
    {
        var store = new SqliteUserStore(_dbPath);
        var a = store.Create("rene", UserRoles.Member);
        var b = store.Create("rene", UserRoles.Member);

        Assert.NotEqual(a.Discriminator, b.Discriminator);
        Assert.Equal(a.Id, store.FindByName("rene", a.Discriminator)!.Id);
        Assert.Equal(b.Id, store.FindByName("rene", b.Discriminator)!.Id);
        Assert.Null(store.FindByName("rene", "0000"));
    }

    [Fact]
    public void DiscriminatorUniquenessIsScopedPerName()
    {
        var store = new SqliteUserStore(_dbPath);
        var a = store.Create("rene", UserRoles.Member);

        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        // The same discriminator under another name is accepted by the schema.
        connection.Execute(
            "INSERT INTO users (name, discrim, role, created_ms) VALUES ('alex', @d, 'member', 0)",
            new { d = a.Discriminator });
        // The same (name, discriminator) pair violates the UNIQUE constraint.
        Assert.Throws<SqliteException>(() => connection.Execute(
            "INSERT INTO users (name, discrim, role, created_ms) VALUES ('rene', @d, 'member', 0)",
            new { d = a.Discriminator }));
    }

    [Fact]
    public void EmailRoundTrips()
    {
        var store = new SqliteUserStore(_dbPath);
        var user = store.Create("alex", UserRoles.Member, email: "alex@example.com");

        Assert.Equal("alex@example.com", store.Find(user.Id)!.Email);
    }

    [Fact]
    public void FindByEmailMatchesOnlyTheExactAddress()
    {
        var store = new SqliteUserStore(_dbPath);
        var withEmail = store.Create("rene", UserRoles.Member, email: "rene@gmail.com");
        store.Create("alex", UserRoles.Member);

        Assert.Equal(withEmail.Id, store.FindByEmail("rene@gmail.com")!.Id);
        Assert.Null(store.FindByEmail("nobody@gmail.com"));
        Assert.Null(store.FindByEmail(""));
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}

public class SqliteSessionStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-ses-{Guid.NewGuid():N}.db");

    [Fact]
    public void IssueResolveRoundTripSurvivesReopen()
    {
        var users = new SqliteUserStore(_dbPath);
        var user = users.Create("rene", UserRoles.Member);

        string token;
        {
            var sessions = new SqliteSessionStore(_dbPath);
            token = sessions.Issue(user.Id);
        }

        var reopened = new SqliteSessionStore(_dbPath);
        Assert.Equal(user.Id, reopened.Resolve(token));
    }

    [Fact]
    public void SessionsAreStoredHashedNotPlaintext()
    {
        var users = new SqliteUserStore(_dbPath);
        var user = users.Create("rene", UserRoles.Member);
        var sessions = new SqliteSessionStore(_dbPath);
        var token = sessions.Issue(user.Id);

        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        var stored = (string?)connection.ExecuteScalar(
            "SELECT token_hash FROM sessions WHERE user_id = @id", new { id = user.Id });

        Assert.NotNull(stored);
        Assert.NotEqual(token, stored);
        Assert.Equal(64, stored.Length); // SHA-256 hex
    }

    [Fact]
    public void RevokeInvalidatesOnlyTheRevokedSession()
    {
        var users = new SqliteUserStore(_dbPath);
        var user = users.Create("rene", UserRoles.Member);
        var sessions = new SqliteSessionStore(_dbPath);
        var kept = sessions.Issue(user.Id);
        var revoked = sessions.Issue(user.Id);

        Assert.True(sessions.Revoke(revoked));

        Assert.Null(sessions.Resolve(revoked));
        Assert.Equal(user.Id, sessions.Resolve(kept));
    }

    [Fact]
    public void ResolveUnknownTokenIsNull()
    {
        var sessions = new SqliteSessionStore(_dbPath);
        Assert.Null(sessions.Resolve("ses_doesnotexist"));
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}

public class SqliteInviteStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-inv-{Guid.NewGuid():N}.db");
    private static readonly long Now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [Fact]
    public void SingleUseInviteBurnsOnClaim()
    {
        var invites = new SqliteInviteStore(_dbPath);
        var token = invites.Mint("general", maxUses: 1, createdBy: "owner");

        Assert.True(invites.TryConsume(token, "general", Now));
        Assert.False(invites.TryConsume(token, "general", Now));
    }

    [Fact]
    public void MultiUseInviteHonorsItsCount()
    {
        var invites = new SqliteInviteStore(_dbPath);
        var token = invites.Mint("general", maxUses: 3);

        Assert.True(invites.TryConsume(token, "general", Now));
        Assert.True(invites.TryConsume(token, "general", Now));
        Assert.True(invites.TryConsume(token, "general", Now));
        Assert.False(invites.TryConsume(token, "general", Now));
    }

    [Fact]
    public void ExpiredInviteIsRejected()
    {
        var invites = new SqliteInviteStore(_dbPath);
        var token = invites.Mint("general", maxUses: 5, expiresMs: Now - 1);

        Assert.False(invites.TryConsume(token, "general", Now));
    }

    [Fact]
    public void InviteIsRoomScoped()
    {
        var invites = new SqliteInviteStore(_dbPath);
        var token = invites.Mint("general", maxUses: 5);

        Assert.False(invites.TryConsume(token, "gaming", Now));
        Assert.True(invites.TryConsume(token, "general", Now));
    }

    [Fact]
    public void RevokedInviteIsRejectedAndVisibleInList()
    {
        var invites = new SqliteInviteStore(_dbPath);
        var token = invites.Mint("general", maxUses: 5, createdBy: "owner#1234");
        Assert.True(invites.TryConsume(token, "general", Now));

        Assert.True(invites.Revoke(token));
        Assert.False(invites.TryConsume(token, "general", Now));

        var listed = Assert.Single(invites.List());
        Assert.Equal(token, listed.Token);
        Assert.Equal("general", listed.Room);
        Assert.Equal(5, listed.MaxUses);
        Assert.Equal(1, listed.Uses);
        Assert.Equal("owner#1234", listed.CreatedBy);
        Assert.True(listed.IsRevoked);
    }

    [Fact]
    public void LegacyRoomTokensActAsUnlimitedInvites()
    {
        // Back-compat: pre-identity `tok_` rows minted by SqliteTokenStore keep
        // working after the migration folds them into the invites table.
        string token;
        {
            var legacy = new SqliteTokenStore(_dbPath);
            token = legacy.Mint("general");
        }

        var invites = new SqliteInviteStore(_dbPath);
        for (var i = 0; i < 5; i++)
            Assert.True(invites.TryConsume(token, "general", Now));
        Assert.False(invites.TryConsume(token, "gaming", Now));
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}

public class SqliteBootstrapStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-boot-{Guid.NewGuid():N}.db");

    [Fact]
    public void FreshDatabaseIssuesBootstrapTokenExactlyOnce()
    {
        var store = new SqliteBootstrapStore(_dbPath);
        var token = store.EnsureBootstrapToken();

        Assert.NotNull(token);
        Assert.StartsWith("boot_", token);
        Assert.Null(store.EnsureBootstrapToken());
    }

    [Fact]
    public void RedeemWorksOnceAndSurvivesReopen()
    {
        string token;
        {
            var store = new SqliteBootstrapStore(_dbPath);
            token = store.EnsureBootstrapToken()!;
            Assert.True(store.TryRedeem(token));
        }

        var reopened = new SqliteBootstrapStore(_dbPath);
        Assert.False(reopened.TryRedeem(token));
        Assert.Null(reopened.EnsureBootstrapToken());
    }

    [Fact]
    public void RedeemRejectsWrongToken()
    {
        var store = new SqliteBootstrapStore(_dbPath);
        store.EnsureBootstrapToken();

        Assert.False(store.TryRedeem("boot_wrong"));
    }

    [Fact]
    public void IsClaimableTracksTheBootstrapLifecycle()
    {
        var store = new SqliteBootstrapStore(_dbPath);

        // Pre-bootstrap database (legacy DB, or never booted): no row —
        // not a fresh install awaiting its owner.
        Assert.False(store.IsClaimable());

        var token = store.EnsureBootstrapToken();
        Assert.NotNull(token);
        Assert.True(store.IsClaimable());

        // A failed redemption leaves the claim open.
        Assert.False(store.TryRedeem("boot_wrong"));
        Assert.True(store.IsClaimable());

        Assert.True(store.TryRedeem(token!));
        Assert.False(store.IsClaimable());
    }

    public void Dispose()
    {
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
