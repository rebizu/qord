using Dapper;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Bot accounts (bot-api_20260924 phase 1): admin-minted voice-only citizens
// with a `bot_` token hashed at rest, standing membership in one room, and a
// revocable (never deleted) account row. Tests run against real database
// files so reopen-proves-persistence, matching IdentityStoreTests conventions.
public class SqliteBotStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-bots-{Guid.NewGuid():N}.db");

    [Fact]
    public void MintCreatesBotAccountMembershipAndToken()
    {
        var bots = new SqliteBotStore(_dbPath);

        var (user, token) = bots.Mint("musicbot", "general");

        Assert.Equal(UserRoles.Bot, user.Role);
        Assert.Matches("^[0-9]{4}$", user.Discriminator);
        Assert.StartsWith("bot_", token);

        // Standing membership in the mint room, as the AUTH gate requires.
        var users = new SqliteUserStore(_dbPath);
        Assert.True(users.IsMember(user.Id, "general"));
        Assert.False(users.IsMember(user.Id, "gaming"));

        // Round-trips across reopen (the process restarts between mint and bot sign-in).
        var reopened = new SqliteBotStore(_dbPath);
        var resolved = reopened.Resolve(token);
        Assert.NotNull(resolved);
        Assert.Equal(user.Id, resolved.Id);
        Assert.Equal("musicbot", resolved.Name);
        Assert.Equal(UserRoles.Bot, resolved.Role);
    }

    [Fact]
    public void TokensAreStoredHashedNotPlaintext()
    {
        var bots = new SqliteBotStore(_dbPath);
        var (user, token) = bots.Mint("musicbot", "general");

        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _dbPath }.ToString());
        connection.Open();
        var stored = (string?)connection.ExecuteScalar(
            "SELECT token_hash FROM bots WHERE user_id = @id", new { id = user.Id });

        Assert.NotNull(stored);
        Assert.NotEqual(token, stored);
        Assert.Equal(64, stored.Length); // SHA-256 hex
    }

    [Fact]
    public void SameNameBotsGetDifferentDiscriminators()
    {
        var bots = new SqliteBotStore(_dbPath);
        var (a, _) = bots.Mint("musicbot", "general");
        var (b, _) = bots.Mint("musicbot", "general");

        Assert.NotEqual(a.Discriminator, b.Discriminator);
    }

    [Fact]
    public void ResolveUnknownTokenIsNull()
    {
        var bots = new SqliteBotStore(_dbPath);
        Assert.Null(bots.Resolve("bot_doesnotexist"));
    }

    [Fact]
    public void ListCarriesIdentityRoomAndRevokedFlag()
    {
        var bots = new SqliteBotStore(_dbPath);
        var (a, _) = bots.Mint("alpha", "general");
        var (b, _) = bots.Mint("beta", "gaming");

        Assert.True(bots.Revoke(b.Id));

        var listed = bots.List();
        Assert.Equal(2, listed.Count);
        var rowA = listed.Single(row => row.Id == a.Id);
        Assert.Equal("alpha", rowA.Name);
        Assert.Equal(a.Discriminator, rowA.Discriminator);
        Assert.Equal("general", rowA.Room);
        Assert.Equal(a.Id, rowA.UserId);
        Assert.False(rowA.IsRevoked);
        var rowB = listed.Single(row => row.Id == b.Id);
        Assert.Equal("gaming", rowB.Room);
        Assert.True(rowB.IsRevoked);
    }

    [Fact]
    public void RevokeInvalidatesTheTokenOnlyForThatBot()
    {
        var bots = new SqliteBotStore(_dbPath);
        var (_, kept) = bots.Mint("alpha", "general");
        var (b, revokedToken) = bots.Mint("beta", "general");

        Assert.True(bots.Revoke(b.Id));
        Assert.Null(bots.Resolve(revokedToken));
        Assert.NotNull(bots.Resolve(kept));

        // Revoking again is false: the token was already dead.
        Assert.False(bots.Revoke(b.Id));

        // Revocation survives reopen; the account row stays (never deleted).
        var reopened = new SqliteBotStore(_dbPath);
        Assert.Null(reopened.Resolve(revokedToken));
        Assert.Contains(reopened.List(), row => row.Id == b.Id && row.IsRevoked);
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
