using Dapper;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Per-channel permissions (channel-permissions_20260923 phase 1): per-room
// settings thresholds, per-room roles, and the effective-role fold
// (account owner/admin are room admins everywhere; per-room roles layer
// on top for everyone else).
public class RoomAccessStoreTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-ra-{Guid.NewGuid():N}.db");
    private readonly SqliteRoomAccessStore _store;
    private readonly SqliteUserStore _users;

    public RoomAccessStoreTests()
    {
        _store = new SqliteRoomAccessStore(_dbPath);
        _users = new SqliteUserStore(_dbPath);
    }

    [Fact]
    public void SettingsDefaultToOpenOnFirstTouch()
    {
        var settings = _store.Settings("general");
        Assert.Equal("member", settings.PostMin);
        Assert.Equal("member", settings.VoiceMin);
    }

    [Fact]
    public void SettingsRoundTripAndStayPerRoom()
    {
        _store.SetSettings("general", "moderator", "admin");

        var general = _store.Settings("general");
        Assert.Equal("moderator", general.PostMin);
        Assert.Equal("admin", general.VoiceMin);
        // Other rooms are untouched.
        var gaming = _store.Settings("gaming");
        Assert.Equal("member", gaming.PostMin);
    }

    [Fact]
    public void SettingsRejectUnknownRoleNames()
    {
        Assert.Throws<ArgumentException>(() => _store.SetSettings("general", "boss", "member"));
        Assert.Throws<ArgumentException>(() => _store.SetSettings("general", "member", "owner"));
    }

    [Fact]
    public void RoomRolesRoundTripAndUpdateInPlace()
    {
        var user = _users.Create("rene", UserRoles.Member);
        Assert.Equal("member", _store.RoomRole("general", user.Id)); // implicit default

        _store.SetRoomRole("general", user.Id, "moderator");
        Assert.Equal("moderator", _store.RoomRole("general", user.Id));

        _store.SetRoomRole("general", user.Id, "admin");
        Assert.Equal("admin", _store.RoomRole("general", user.Id));

        // member = no row at all.
        _store.SetRoomRole("general", user.Id, "member");
        Assert.Equal("member", _store.RoomRole("general", user.Id));
    }

    [Fact]
    public void RoomRolesRejectUnknownRoleNames()
    {
        var user = _users.Create("rene", UserRoles.Member);
        Assert.Throws<ArgumentException>(() => _store.SetRoomRole("general", user.Id, "owner"));
    }

    [Fact]
    public void EffectiveRoleFoldsAccountOverPerRoom()
    {
        var owner = _users.Create("opa", UserRoles.Owner);
        var admin = _users.Create("adm", UserRoles.Admin);
        var member = _users.Create("mem", UserRoles.Member);
        var mod = _users.Create("mod", UserRoles.Member);
        _store.SetRoomRole("general", mod.Id, "moderator");
        // A per-room 'member' entry cannot demote an account admin.
        _store.SetRoomRole("general", admin.Id, "member");

        Assert.Equal("admin", _store.EffectiveRole("general", owner.Id));
        Assert.Equal("admin", _store.EffectiveRole("general", admin.Id));
        Assert.Equal("moderator", _store.EffectiveRole("general", mod.Id));
        Assert.Equal("member", _store.EffectiveRole("general", member.Id));
        // Unknown users and other rooms stay at the floor.
        Assert.Equal("member", _store.EffectiveRole("general", 999));
        Assert.Equal("member", _store.EffectiveRole("gaming", mod.Id));
    }

    [Fact]
    public void RoomRolesListCarriesNamesAndFiltersByRoom()
    {
        var alice = _users.Create("alice", UserRoles.Member);
        var bob = _users.Create("bob", UserRoles.Member);
        _store.SetRoomRole("general", alice.Id, "moderator");
        _store.SetRoomRole("gaming", bob.Id, "admin");

        var rows = _store.RoomRoles("general");
        var row = Assert.Single(rows);
        Assert.Equal(alice.Id, row.UserId);
        Assert.Equal("alice", row.Name);
        Assert.Equal("moderator", row.Role);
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
