using Xunit;
using Qord.Sfu.Auth;
using Qord.Sfu.Storage;
using Qord.Sfu.Protocol;
using Qord.Sfu.Rooms;

namespace Qord.Sfu.Tests;

// Token auth is the v1 decision (handoff §8.2): invite/room tokens only, no
// SMTP. A minted token grants access to exactly one room.
public class TokenStoreTests
{
    [Fact]
    public void MintedTokenValidatesForItsRoom()
    {
        var store = new InMemoryTokenStore();
        var token = store.Mint("general");

        Assert.True(store.Validate(token, "general"));
    }

    [Fact]
    public void MintedTokenRejectedForOtherRoom()
    {
        var store = new InMemoryTokenStore();
        var token = store.Mint("general");

        Assert.False(store.Validate(token, "gaming"));
    }

    [Fact]
    public void UnknownTokenRejected()
    {
        var store = new InMemoryTokenStore();

        Assert.False(store.Validate("tok_does_not_exist", "general"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void BlankTokenRejected(string token)
    {
        var store = new InMemoryTokenStore();

        Assert.False(store.Validate(token, "general"));
    }

    [Fact]
    public void MintedTokensAreUnique()
    {
        var store = new InMemoryTokenStore();

        Assert.NotEqual(store.Mint("general"), store.Mint("general"));
    }
}

// Room registry: rooms are created on first join, removed when empty; a
// session holds one membership at a time; publications and subscriptions are
// keyed per room and per sid (handoff §2 fan-out model).
public class RoomRegistryTests
{
    private sealed class FakeSession : ISfuSession
    {
        public string Name { get; set; } = "anon";
        public string? RoomName { get; set; }
        public QordUser? User { get; set; }
        public string ConnectionId { get; } = Guid.NewGuid().ToString("N");
    }

    private readonly RoomRegistry _registry = new();
    private readonly List<RoomEvent> _events = new();

    public RoomRegistryTests()
    {
        _registry.Event += e => _events.Add(e);
    }

    [Fact]
    public void JoinCreatesRoomAndAddsMember()
    {
        var session = new FakeSession { Name = "alice" };

        var room = _registry.Join(session, "general");

        Assert.Equal("general", room.Name);
        Assert.Contains(session, room.Members);
        Assert.Equal("general", session.RoomName);
    }

    [Fact]
    public void SecondJoinerSharesTheRoomInstance()
    {
        var alice = new FakeSession { Name = "alice" };
        var bob = new FakeSession { Name = "bob" };

        var room1 = _registry.Join(alice, "general");
        var room2 = _registry.Join(bob, "general");

        Assert.Same(room1, room2);
        Assert.Equal(2, room1.Members.Count);
    }

    [Fact]
    public void SessionCannotJoinTwoRooms()
    {
        var alice = new FakeSession { Name = "alice" };
        _registry.Join(alice, "general");

        Assert.Throws<InvalidOperationException>(() => _registry.Join(alice, "gaming"));
    }

    [Fact]
    public void LeaveRemovesMemberAndEmptyRoomDisappears()
    {
        var alice = new FakeSession { Name = "alice" };
        var room = _registry.Join(alice, "general");

        _registry.Leave(alice);

        Assert.False(_registry.TryGetRoom("general", out _));
        Assert.Null(alice.RoomName);
        Assert.Empty(room.Members);
    }

    [Fact]
    public void JoinAndLeaveRaiseMembershipEvents()
    {
        var alice = new FakeSession { Name = "alice" };

        _registry.Join(alice, "general");
        _registry.Leave(alice);

        Assert.Contains(_events, e => e.Kind == RoomEventKind.MemberJoined && e.Room == "general" && e.MemberName == "alice");
        Assert.Contains(_events, e => e.Kind == RoomEventKind.MemberLeft && e.Room == "general" && e.MemberName == "alice");
    }

    [Fact]
    public void PublishRegistersSidInSessionRoom()
    {
        var alice = new FakeSession { Name = "alice" };
        var room = _registry.Join(alice, "general");

        room.Publish(alice, sid: 3, SfuMedia.Video, rung: 1);

        Assert.True(room.TryGetPublication(3, out var pub));
        Assert.Same(alice, pub!.Publisher);
        Assert.Equal(SfuMedia.Video, pub.Media);
    }

    [Fact]
    public void PublishRequiresMembership()
    {
        var outsider = new FakeSession { Name = "mallory" };
        var room = _registry.Join(new FakeSession { Name = "alice" }, "general");

        Assert.Throws<InvalidOperationException>(() => room.Publish(outsider, 3, SfuMedia.Video, rung: 1));
    }

    [Fact]
    public void UnpublishRemovesSid()
    {
        var alice = new FakeSession { Name = "alice" };
        var room = _registry.Join(alice, "general");
        room.Publish(alice, 3, SfuMedia.Video, rung: 1);

        room.Unpublish(alice, 3);

        Assert.False(room.TryGetPublication(3, out _));
    }

    [Fact]
    public void SubscribeTracksSubscriberPerSid()
    {
        var alice = new FakeSession { Name = "alice" };
        var bob = new FakeSession { Name = "bob" };
        var room = _registry.Join(alice, "general");
        _registry.Join(bob, "general");
        room.Publish(alice, 3, SfuMedia.Video, rung: 1);

        room.Subscribe(bob, 3, RungSelection.Auto);

        var pub = room.TryGetPublication(3, out var p) ? p : null;
        Assert.NotNull(pub);
        Assert.Contains(bob, pub!.Subscribers);
    }

    [Fact]
    public void SubscribeToUnknownSidRejected()
    {
        var bob = new FakeSession { Name = "bob" };
        var room = _registry.Join(bob, "general");

        Assert.Throws<InvalidOperationException>(() => room.Subscribe(bob, 9, RungSelection.Auto));
    }
}
