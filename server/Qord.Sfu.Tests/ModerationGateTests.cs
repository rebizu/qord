using Qord.Sfu;
using Qord.Sfu.Storage;
using Xunit;

namespace Qord.Sfu.Tests;

// Moderation gate decision matrix (moderation-core_20260929 phase 1): who
// may run moderation verbs. Account roles owner/admin/moderator pass
// everywhere; a per-room room_roles 'admin' passes in that room; a per-room
// 'moderator' does NOT (spec: only room_roles admin counts); member and bot
// never pass. Pure logic — the TS side mirrors it node-tested.
public class ModerationGateTests
{
    [Theory]
    [InlineData(UserRoles.Owner, RoomAccess.Member, true)]
    [InlineData(UserRoles.Admin, RoomAccess.Member, true)]
    [InlineData(UserRoles.Moderator, RoomAccess.Member, true)]
    [InlineData(UserRoles.Member, RoomAccess.Admin, true)]
    [InlineData(UserRoles.Member, RoomAccess.Moderator, false)]
    [InlineData(UserRoles.Member, RoomAccess.Member, false)]
    [InlineData(UserRoles.Bot, RoomAccess.Admin, false)]
    public void CanModerateFollowsTheMatrix(string accountRole, string effectiveRoomRole, bool expected)
    {
        Assert.Equal(expected, ModerationGate.CanModerate(accountRole, effectiveRoomRole));
    }

    [Fact]
    public void AdminOnlyVerbsRejectModerators()
    {
        // The moderator account role must NOT leak into admin verbs
        // (INVITE_MINT, SETTINGS_SET, ROOM_ROLE, RECORD_START, ...): those
        // keep the owner/admin gate.
        Assert.True(UserRoles.IsAdmin(UserRoles.Owner));
        Assert.True(UserRoles.IsAdmin(UserRoles.Admin));
        Assert.False(UserRoles.IsAdmin(UserRoles.Moderator));
        Assert.False(UserRoles.IsAdmin(UserRoles.Member));
        Assert.False(UserRoles.IsAdmin(UserRoles.Bot));
    }

    [Fact]
    public void ModeratorRoleIsRankable()
    {
        // The account-level moderator folds into the room-effective ladder
        // below admin — room thresholds keep working for it.
        Assert.Equal(1, RoomAccess.Rank(RoomAccess.Moderator));
        Assert.Equal(2, RoomAccess.Rank(RoomAccess.Admin));
    }
}
