using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Configuration;
using Qord.Sfu.Auth;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// OIDC signup foundation (oidc-signup_20260922): the Auth:Oidc config binding
// and the provider-identity store. Config tests pin the "off unless valid"
// rule — missing or invalid config disables the provider with a warning and
// never crashes the server.
public class OidcOptionsTests
{
    private const string Section = "Auth:Oidc";

    private static IConfiguration Config(params (string Key, string? Value)[] pairs)
    {
        var dict = pairs.ToDictionary(p => p.Key, p => p.Value);
        return new ConfigurationBuilder().AddInMemoryCollection(dict!).Build();
    }

    [Fact]
    public void AbsentSectionIsDisabledByDefault()
    {
        var options = OidcOptions.FromConfiguration(Config());

        Assert.False(options.Enabled);
    }

    [Fact]
    public void NullConfigurationNeverCrashes()
    {
        var options = OidcOptions.FromConfiguration(null);

        Assert.False(options.Enabled);
    }

    [Fact]
    public void EnabledFlagAloneIsNotEnough()
    {
        var warnings = new List<string>();
        var options = OidcOptions.FromConfiguration(
            Config((Section + ":Enabled", "true")), warn: warnings.Add);

        Assert.False(options.Enabled);
        Assert.Single(warnings);
    }

    [Fact]
    public void ValidConfigEnablesProvider()
    {
        var options = OidcOptions.FromConfiguration(Config(
            (Section + ":Enabled", "true"),
            (Section + ":Issuer", "https://accounts.google.com"),
            (Section + ":ClientId", "my-client"),
            (Section + ":ClientSecret", "my-secret"),
            (Section + ":Label", "Google")));

        Assert.True(options.Enabled);
        Assert.Equal("https://accounts.google.com", options.Issuer);
        Assert.Equal("my-client", options.ClientId);
        Assert.Equal("my-secret", options.ClientSecret);
        Assert.Equal("Google", options.Label);
    }

    [Fact]
    public void LabelDefaultsToTheIssuerHost()
    {
        var options = OidcOptions.FromConfiguration(Config(
            (Section + ":Enabled", "true"),
            (Section + ":Issuer", "https://accounts.google.com"),
            (Section + ":ClientId", "c"),
            (Section + ":ClientSecret", "s")));

        Assert.Equal("accounts.google.com", options.Label);
    }

    [Fact]
    public void MissingClientSecretDisablesProviderWithWarning()
    {
        var warnings = new List<string>();
        var options = OidcOptions.FromConfiguration(Config(
            (Section + ":Enabled", "true"),
            (Section + ":Issuer", "https://accounts.google.com"),
            (Section + ":ClientId", "my-client")), warn: warnings.Add);

        Assert.False(options.Enabled);
        Assert.Single(warnings);
    }

    [Fact]
    public void InvalidIssuerUrlDisablesProvider()
    {
        var warnings = new List<string>();
        var options = OidcOptions.FromConfiguration(Config(
            (Section + ":Enabled", "true"),
            (Section + ":Issuer", "not-a-url"),
            (Section + ":ClientId", "c"),
            (Section + ":ClientSecret", "s")), warn: warnings.Add);

        Assert.False(options.Enabled);
        Assert.Single(warnings);
    }
}

// Provider identities: one account may hold several links; (provider,
// provider_uid) is the unique lookup key. Real database files so
// reopen-proves-persistence, matching IdentityStoreTests conventions.
public class SqliteIdentityStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-ident-{Guid.NewGuid():N}.db");

    [Fact]
    public void LinkAndResolveRoundTrip()
    {
        var user = new SqliteUserStore(_dbPath).Create("rene", UserRoles.Member);
        var identities = new SqliteIdentityStore(_dbPath);

        identities.Link("google", "108452187654", "rene@gmail.com", user.Id);

        var resolved = identities.Resolve("google", "108452187654");
        Assert.NotNull(resolved);
        Assert.Equal(user.Id, resolved.UserId);
        Assert.Equal("rene@gmail.com", resolved.Email);
    }

    [Fact]
    public void ResolveUnknownIdentityIsNull()
    {
        var identities = new SqliteIdentityStore(_dbPath);

        Assert.Null(identities.Resolve("google", "nobody"));
    }

    [Fact]
    public void DuplicateProviderUidViolatesUniqueness()
    {
        var user = new SqliteUserStore(_dbPath).Create("rene", UserRoles.Member);
        var identities = new SqliteIdentityStore(_dbPath);
        identities.Link("google", "108452187654", "rene@gmail.com", user.Id);

        // The callback flow resolves first and links only when absent, so the
        // UNIQUE violation only fires on a race — surfaced, not swallowed,
        // as the provider-neutral conflict type (storage-providers_20260929).
        Assert.Throws<StorageConflictException>(() =>
            identities.Link("google", "108452187654", "rene@gmail.com", user.Id));
    }

    [Fact]
    public void OneAccountHoldsSeveralProviderLinks()
    {
        var user = new SqliteUserStore(_dbPath).Create("rene", UserRoles.Member);
        var identities = new SqliteIdentityStore(_dbPath);

        identities.Link("google", "108452187654", "rene@gmail.com", user.Id);
        identities.Link("keycloak", "abc-123", "rene@corp.example", user.Id);
        identities.Link("google", "999888777", "rene.work@gmail.com", user.Id);

        Assert.Equal(user.Id, identities.Resolve("google", "108452187654")!.UserId);
        Assert.Equal(user.Id, identities.Resolve("keycloak", "abc-123")!.UserId);
        Assert.Equal(user.Id, identities.Resolve("google", "999888777")!.UserId);
    }

    [Fact]
    public void LinksSurviveReopen()
    {
        var user = new SqliteUserStore(_dbPath).Create("rene", UserRoles.Member);
        {
            var identities = new SqliteIdentityStore(_dbPath);
            identities.Link("google", "108452187654", "rene@gmail.com", user.Id);
        }

        var reopened = new SqliteIdentityStore(_dbPath);
        Assert.Equal(user.Id, reopened.Resolve("google", "108452187654")!.UserId);
    }

    [Fact]
    public void ResolvedIdentityIssuesWorkingSession()
    {
        // Session issuance is the track-1 store, shared unchanged: resolving
        // an identity yields a user id the session store accepts as-is.
        var user = new SqliteUserStore(_dbPath).Create("rene", UserRoles.Member);
        var identities = new SqliteIdentityStore(_dbPath);
        identities.Link("google", "108452187654", "rene@gmail.com", user.Id);
        var sessions = new SqliteSessionStore(_dbPath);

        var userId = identities.Resolve("google", "108452187654")!.UserId;
        var token = sessions.Issue(userId);

        Assert.Equal(user.Id, sessions.Resolve(token));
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
