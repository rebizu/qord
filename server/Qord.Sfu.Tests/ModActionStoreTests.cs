using Qord.Sfu.Storage;
using Xunit;

// NOTE: mod_actions.user_id REFERENCES users(id) and SQLite enforces the
// FK — every scenario creates its accounts first via SqliteUserStore.

namespace Qord.Sfu.Tests;

// mod_actions store (moderation-core_20260929 phase 1): room-scoped
// moderation rows (kind ban|voice_mute, nullable expires_ms = permanent),
// lazy-expiry active lookup, listing, removal, and the hourly sweep.
public class ModActionStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-mod-{Guid.NewGuid():N}.db");
    private readonly SqliteModStore _store;
    private readonly SqliteUserStore _users;

    public ModActionStoreTests()
    {
        _store = new SqliteModStore(_dbPath);
        _users = new SqliteUserStore(_dbPath);
    }

    /// <summary>Real account rows (the FK demands them); ids 1..N in order.</summary>
    private void SeedUsers(int count)
    {
        for (var i = 0; i < count; i++)
            _users.Create($"user{i}", UserRoles.Member);
    }

    [Fact]
    public void AddAndLookUpRoundTripsAllFields()
    {
        SeedUsers(10);
        var action = _store.Add("general", 7, ModActionKind.Ban, expiresMs: null, reason: "spam", createdBy: "rene#0001");
        Assert.True(action.Id > 0);
        var found = _store.ActiveLookup("general", 7, ModActionKind.Ban, nowMs: action.CreatedMs + 1);
        Assert.NotNull(found);
        Assert.Equal("general", found!.Room);
        Assert.Equal(7, found.UserId);
        Assert.Equal(ModActionKind.Ban, found.Kind);
        Assert.Null(found.ExpiresMs);
        Assert.Equal("spam", found.Reason);
        Assert.Equal("rene#0001", found.CreatedBy);
    }

    [Fact]
    public void TimedExpiryIsHonoredLazily()
    {
        SeedUsers(10);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _store.Add("general", 7, ModActionKind.Ban, expiresMs: now + 60_000, reason: null, createdBy: "rene#0001");
        Assert.NotNull(_store.ActiveLookup("general", 7, ModActionKind.Ban, nowMs: now));
        Assert.NotNull(_store.ActiveLookup("general", 7, ModActionKind.Ban, nowMs: now + 59_999));
        // Expired: the lookup itself retires it — no sweep required.
        Assert.Null(_store.ActiveLookup("general", 7, ModActionKind.Ban, nowMs: now + 60_000));
    }

    [Fact]
    public void KindsAndRoomsAreIndependent()
    {
        SeedUsers(10);
        _store.Add("general", 7, ModActionKind.Ban, null, null, null);
        _store.Add("gaming", 7, ModActionKind.Ban, null, null, null);
        Assert.NotNull(_store.ActiveLookup("general", 7, ModActionKind.Ban, 0));
        // A voice mute does not satisfy a ban check, and vice versa.
        _store.Add("general", 8, ModActionKind.VoiceMute, null, null, null);
        Assert.Null(_store.ActiveLookup("general", 8, ModActionKind.Ban, 0));
        Assert.NotNull(_store.ActiveLookup("general", 8, ModActionKind.VoiceMute, 0));
    }

    [Fact]
    public void ListActiveExcludesExpiredAndOtherKinds()
    {
        SeedUsers(10);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _store.Add("general", 1, ModActionKind.Ban, null, "perm", "rene#0001");
        _store.Add("general", 2, ModActionKind.Ban, now + 60_000, "timed", "rene#0001");
        _store.Add("general", 3, ModActionKind.Ban, now - 1, "expired", "rene#0001");
        _store.Add("general", 4, ModActionKind.VoiceMute, null, "mute", "rene#0001");

        var bans = _store.ListActive("general", ModActionKind.Ban, nowMs: now);
        Assert.Equal(2, bans.Count);
        Assert.All(bans, (b) => Assert.Equal(ModActionKind.Ban, b.Kind));

        var mutes = _store.ListActive("general", ModActionKind.VoiceMute, nowMs: now);
        Assert.Single(mutes);
    }

    [Fact]
    public void RemoveRetiresAndReports()
    {
        SeedUsers(10);
        _store.Add("general", 7, ModActionKind.Ban, null, null, null);
        Assert.True(_store.Remove("general", 7, ModActionKind.Ban));
        Assert.Null(_store.ActiveLookup("general", 7, ModActionKind.Ban, 0));
        Assert.False(_store.Remove("general", 7, ModActionKind.Ban));
        Assert.False(_store.Remove("nowhere", 7, ModActionKind.Ban));
    }

    [Fact]
    public void SweepRetiresExpiredRowsAndCountsThem()
    {
        SeedUsers(10);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _store.Add("general", 1, ModActionKind.Ban, now - 5_000, null, null);
        _store.Add("general", 2, ModActionKind.VoiceMute, now - 5_000, null, null);
        _store.Add("general", 3, ModActionKind.Ban, now + 5_000, null, null);
        _store.Add("general", 4, ModActionKind.Ban, null, null, null);

        Assert.Equal(2, _store.SweepExpired(nowMs: now));
        // The sweep is a tidy-up: active rows survive, expired are gone.
        Assert.NotNull(_store.ActiveLookup("general", 3, ModActionKind.Ban, now));
        Assert.Null(_store.ActiveLookup("general", 1, ModActionKind.Ban, now));
        Assert.Equal(0, _store.SweepExpired(nowMs: now));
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
