using System.Text.Json;
using Xunit;
using Qord.Sfu.Protocol;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// Golden control transcript (handoff §7 drift gate): one fixture at
// tools/golden/control-transcript.json is executed by BOTH this suite and the
// @qord/protocol node tests. Changing a verb requires moving the fixture and
// both implementations in the same commit — drift fails a gate, not a call.
public class GoldenTranscriptTests
{
    private static JsonElement Fixture()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "control-transcript.json");
        Assert.True(File.Exists(path), $"golden fixture missing: {path}");
        return JsonDocument.Parse(File.ReadAllText(path)).RootElement;
    }

    [Fact]
    public void ClientVerbBuildersMatchTheGoldenLines()
    {
        var lines = Fixture().GetProperty("lines");

        Assert.Equal(lines.GetProperty("join").GetString(), SfuLines.Join("general", "alice"));
        Assert.Equal(lines.GetProperty("auth").GetString(), SfuLines.Auth("tok_abc123"));
        Assert.Equal(lines.GetProperty("publish").GetString(), SfuLines.Publish(3, SfuMedia.Video));
        Assert.Equal(lines.GetProperty("publishRung").GetString(), SfuLines.Publish(5, SfuMedia.Video, 1));
        Assert.Equal(lines.GetProperty("publishRung3").GetString(), SfuLines.Publish(8, SfuMedia.Video, 3));
        Assert.Equal(lines.GetProperty("publishScreen").GetString(), SfuLines.Publish(6, SfuMedia.Video, 1, "screen"));
        Assert.Equal(lines.GetProperty("unpublish").GetString(), SfuLines.Unpublish(3));
        Assert.Equal(lines.GetProperty("subscribeAuto").GetString(), SfuLines.Subscribe(7, RungSelection.Auto));
        Assert.Equal(lines.GetProperty("subscribeRung2").GetString(), SfuLines.Subscribe(7, RungSelection.Rung2));
        Assert.Equal(lines.GetProperty("subscribeRung3").GetString(), SfuLines.Subscribe(7, RungSelection.Rung3));
        Assert.Equal(lines.GetProperty("unsubscribe").GetString(), SfuLines.Unsubscribe(7));
        Assert.Equal(lines.GetProperty("keyframe").GetString(), SfuLines.Keyframe(3, 42));
        var msgEvent = Fixture().GetProperty("events").GetProperty("msg");
        Assert.Equal(Fixture().GetProperty("serverLines").GetProperty("msg").GetString(), SfuLines.Chat(
            msgEvent.GetProperty("from").GetString()!,
            msgEvent.GetProperty("tsMs").GetInt64(),
            msgEvent.GetProperty("text").GetString()!));
        Assert.Equal(lines.GetProperty("bye").GetString(), SfuLines.Bye());

        // Identity verbs (users-invites_20260922) — builders must match the
        // fixture exactly, same commit as the TS side and this fixture.
        Assert.Equal(lines.GetProperty("claim").GetString(),
            SfuLines.Claim("inv_abc123", "rene", "general", "1234"));
        Assert.Equal(lines.GetProperty("inviteMint").GetString(),
            SfuLines.InviteMint("gaming", 2, 9999999999999));
        Assert.Equal(lines.GetProperty("inviteList").GetString(), SfuLines.InviteList());
        Assert.Equal(lines.GetProperty("inviteRevoke").GetString(), SfuLines.InviteRevoke("inv_abc123"));
        Assert.Equal(lines.GetProperty("sessionRevoke").GetString(), SfuLines.SessionRevoke("ses_abc123def456"));

        // Bot admin verbs (bot-api_20260924).
        Assert.Equal(lines.GetProperty("botMint").GetString(),
            SfuLines.BotMint("musicbot", "general"));
        Assert.Equal(lines.GetProperty("botList").GetString(), SfuLines.BotList());
        Assert.Equal(lines.GetProperty("botRevoke").GetString(), SfuLines.BotRevoke(1));

        // Recording client verbs (m4-vod-selfhost_20260922).
        Assert.Equal(lines.GetProperty("recordStart").GetString(), SfuLines.RecordStart(3));
        Assert.Equal(lines.GetProperty("recordStop").GetString(), SfuLines.RecordStop(3));
        Assert.Equal(lines.GetProperty("recordings").GetString(), SfuLines.Recordings("general"));

        // Session client verbs (recording-mixing_20260924).
        Assert.Equal(lines.GetProperty("sessionStart").GetString(), SfuLines.SessionStart("general"));
        Assert.Equal(lines.GetProperty("sessionStop").GetString(), SfuLines.SessionStop("general"));
        Assert.Equal(lines.GetProperty("sessions").GetString(), SfuLines.Sessions("general"));

        // Moderation client verbs (moderation-core_20260929): user= carries
        // an account id, or a room-member name for anonymous kicks; optional
        // args are omitted when null.
        Assert.Equal(lines.GetProperty("kick").GetString(), SfuLines.Kick("general", "7"));
        Assert.Equal(lines.GetProperty("kickName").GetString(), SfuLines.Kick("general", "anon1"));
        Assert.Equal(lines.GetProperty("ban").GetString(), SfuLines.Ban("general", "7", 9999999999999, "spam"));
        Assert.Equal(lines.GetProperty("banPlain").GetString(), SfuLines.Ban("general", "7"));
        Assert.Equal(lines.GetProperty("unban").GetString(), SfuLines.Unban("general", "7"));
        Assert.Equal(lines.GetProperty("mute").GetString(), SfuLines.Mute("general", "7"));
        Assert.Equal(lines.GetProperty("unmute").GetString(), SfuLines.Unmute("general", "7"));
        Assert.Equal(lines.GetProperty("msgdel").GetString(), SfuLines.MsgDel(12));
        Assert.Equal(lines.GetProperty("banlist").GetString(), SfuLines.BanList("general"));
        Assert.Equal(lines.GetProperty("roleSet").GetString(), SfuLines.RoleSet(7, UserRoles.Moderator));

        // Reaction client verbs (reactions_20260929): emoji rides
        // URL-escaped like every text arg.
        Assert.Equal(lines.GetProperty("react").GetString(), SfuLines.React("general", 41, "👍"));
        Assert.Equal(lines.GetProperty("unreact").GetString(), SfuLines.Unreact("general", 41, "👍"));

        // Message editing (message-editing_20261005): text rides
        // URL-escaped; the room names the edited message's channel.
        Assert.Equal(lines.GetProperty("msgEdit").GetString(), SfuLines.MsgEdit("general", 41, "edited words"));

        // Typing indicators (typing-indicators_20261005): one client verb.
        Assert.Equal(lines.GetProperty("typing").GetString(), SfuLines.Typing("general"));
    }

    [Fact]
    public void ServerLineBuildersMatchTheGoldenLines()
    {
        var serverLines = Fixture().GetProperty("serverLines");

        Assert.Equal(serverLines.GetProperty("published").GetString(),
            SfuLines.Published("alice", 3, SfuMedia.Audio, null));
        Assert.Equal(serverLines.GetProperty("publishedVideo").GetString(),
            SfuLines.Published("alice", 5, SfuMedia.Video, 1));
        Assert.Equal(serverLines.GetProperty("publishedRung3").GetString(),
            SfuLines.Published("alice", 8, SfuMedia.Video, 3));
        Assert.Equal(serverLines.GetProperty("publishedScreen").GetString(),
            SfuLines.Published("dave", 6, SfuMedia.Video, 1, "screen"));
        Assert.Equal(serverLines.GetProperty("unpublished").GetString(),
            SfuLines.Unpublished("alice", 3, SfuMedia.Audio, null));
        Assert.Equal(serverLines.GetProperty("unpublishedScreen").GetString(),
            SfuLines.Unpublished("dave", 6, SfuMedia.Video, 1, "screen"));
        Assert.Equal(serverLines.GetProperty("viewers").GetString(), SfuLines.Viewers(6, 2));
        Assert.Equal(serverLines.GetProperty("pubs").GetString(), SfuLines.Pubs(new List<(string, byte, SfuMedia, int?, string?)>
        {
            ("alice", 3, SfuMedia.Audio, null, null),
            ("carol", 5, SfuMedia.Video, 2, null),
            ("dave", 6, SfuMedia.Video, 1, "screen"),
            ("erin", 8, SfuMedia.Video, 3, null),
        }));

        // Identity server lines (users-invites_20260922).
        Assert.Equal(serverLines.GetProperty("claimed").GetString(),
            SfuLines.Claimed(1, "rene", "1234", UserRoles.Member, "ses_abc123def456"));
        Assert.Equal(serverLines.GetProperty("ident").GetString(),
            SfuLines.Ident(1, "rene", "1234", UserRoles.Member));

        // Bot lines (bot-api_20260924): the mint reply carries the token
        // exactly once; BOT_ROW is the listing shape (own verb, so a
        // stateless parser can tell rows from the mint reply).
        Assert.Equal(serverLines.GetProperty("bot").GetString(),
            SfuLines.Bot(1, "musicbot", "1234", "general", "bot_abc123def456"));
        Assert.Equal(serverLines.GetProperty("bots").GetString(), SfuLines.Bots(1));
        Assert.Equal(serverLines.GetProperty("botRow").GetString(),
            SfuLines.BotRow(1, "musicbot", "general", 1690000000000, revoked: false));
        Assert.Equal(serverLines.GetProperty("invites").GetString(), SfuLines.Invites(1));
        Assert.Equal(serverLines.GetProperty("invite").GetString(),
            SfuLines.Invite("inv_abc123", "gaming", 2, 0, 9999999999999));
        // No-expiry and revoked shapes stay grammatical.
        Assert.Equal("INVITE token=inv_x room=gaming max_uses=-1 uses=0",
            SfuLines.Invite("inv_x", "gaming", -1, 0));
        Assert.Equal("INVITE token=inv_x room=gaming max_uses=1 uses=1 revoked=true",
            SfuLines.Invite("inv_x", "gaming", 1, 1, revoked: true));
        Assert.Equal(serverLines.GetProperty("joinedIdentity").GetString(),
            SfuLines.Joined("bob", 2, "5678"));
        Assert.Equal(serverLines.GetProperty("joinedBot").GetString(),
            SfuLines.Joined("musicbot", 3, "1234", bot: true));
        Assert.Equal(serverLines.GetProperty("msgUser").GetString(),
            SfuLines.Chat("alice", 1789999999000, "hello world", 1, id: 41));
        // Tombstone replay: EMPTY text is legal wire data (the parsers
        // allow empty k=v values for exactly this).
        Assert.Equal(serverLines.GetProperty("msgTombstone").GetString(),
            SfuLines.Chat("target", 1790000000000, "", 4, id: 9, deleted: true));

        // ACTIVITY (chat-notifications_20261005): cross-channel unread —
        // user= names the SENDER (claimed only), mentioned= the
        // RECIPIENT-scoped server-side scan.
        Assert.Equal(serverLines.GetProperty("activity").GetString(),
            SfuLines.Activity("general", 3, "owner", true));

        // HISTORY (history-pagination_20261005): page-before verb + the
        // HISTORY_DONE terminator closing every paged reply.
        Assert.Equal(Fixture().GetProperty("lines").GetProperty("history").GetString(),
            SfuLines.History("general", 41, 2));
        Assert.Equal(serverLines.GetProperty("historyDone").GetString(),
            SfuLines.HistoryDone("general", 2, true));

        // ROSTER (presence-status_20261005): the server-wide account
        // roster — the name avoids M1's room-scoped voice PRESENCE.
        Assert.Equal(Fixture().GetProperty("lines").GetProperty("roster").GetString(),
            SfuLines.Roster());
        Assert.Equal(Fixture().GetProperty("lines").GetProperty("rosterSet").GetString(),
            SfuLines.RosterSet("away"));
        Assert.Equal(serverLines.GetProperty("rosterCount").GetString(),
            SfuLines.RosterCount(2));
        Assert.Equal(serverLines.GetProperty("rosterRow").GetString(),
            SfuLines.RosterRow(1, "rene", "away", true));

        // Recording server lines (m4-vod-selfhost_20260922).
        Assert.Equal(serverLines.GetProperty("recordingStarted").GetString(),
            SfuLines.Recording(1, 3, "started"));
        Assert.Equal(serverLines.GetProperty("recordingStopped").GetString(),
            SfuLines.Recording(1, 3, "stopped"));
        Assert.Equal(serverLines.GetProperty("recordingsCount").GetString(), SfuLines.RecordingsCount(1));
        Assert.Equal(serverLines.GetProperty("recordingRow").GetString(),
            SfuLines.RecordingRow(1, "general", "rene%231234", 1690000000000, 1690000060000, 58, "completed"));

        // Session lines (recording-mixing_20260924).
        Assert.Equal(serverLines.GetProperty("sessionStarted").GetString(),
            SfuLines.SessionStarted(7, "general", 2));
        Assert.Equal(serverLines.GetProperty("sessionStopped").GetString(),
            SfuLines.SessionStopped(7, "general"));
        Assert.Equal(serverLines.GetProperty("sessionBcast").GetString(),
            SfuLines.Session(7, "general", "started"));
        Assert.Equal(serverLines.GetProperty("sessionsCount").GetString(), SfuLines.SessionsCount(1));
        Assert.Equal(serverLines.GetProperty("sessionRow").GetString(),
            SfuLines.SessionRow(7, "general", 1690000000000, 1690000060000, 2, "completed"));

        // Moderation server lines (moderation-core_20260929). Null optional
        // fields are omitted (INVITE expires_ms precedent).
        Assert.Equal(serverLines.GetProperty("kicked").GetString(),
            SfuLines.Kicked("general", "7", "rene%230001"));
        Assert.Equal(serverLines.GetProperty("kickedName").GetString(),
            SfuLines.Kicked("general", "anon1", "rene%230001"));
        Assert.Equal(serverLines.GetProperty("bans").GetString(), SfuLines.Bans(2));
        Assert.Equal(serverLines.GetProperty("banRow").GetString(),
            SfuLines.BanRow(7, "spam", 9999999999999, "rene%230001"));
        Assert.Equal(serverLines.GetProperty("banRowPlain").GetString(), SfuLines.BanRow(7, null, null, null));
        Assert.Equal(serverLines.GetProperty("msgdelLine").GetString(), SfuLines.MsgDelLine(12));
        Assert.Equal(serverLines.GetProperty("roleLine").GetString(), SfuLines.Role(7, UserRoles.Moderator));

        // Reaction server lines (reactions_20260929): the aggregate rides
        // every update; reactor names ride the backfill row only.
        Assert.Equal(serverLines.GetProperty("reacted").GetString(),
            SfuLines.Reacted(41, 7, "rene", "👍", 2));
        Assert.Equal(serverLines.GetProperty("unreacted").GetString(),
            SfuLines.Unreacted(41, 7, "rene", "👍", 1));
        Assert.Equal(serverLines.GetProperty("reactionsRow").GetString(),
            SfuLines.Reactions(41, "👍", 2, new[] { "rene", "bob" }));

        // Message editing (message-editing_20261005): the broadcast carries
        // the author + the server-stamped edit time; the replayed MSG row
        // gains additive edited_ms (omitted when never edited).
        Assert.Equal(serverLines.GetProperty("msgEdited").GetString(),
            SfuLines.MsgEdited(41, 7, "rene", "edited words", 1790000050000));

        // Typing relays (typing-indicators_20261005): identity rides
        // additively — user= only for claimed accounts.
        Assert.Equal(serverLines.GetProperty("typingRelay").GetString(),
            SfuLines.TypingRelay("general", 7, "rene"));
        Assert.Equal(serverLines.GetProperty("typingAnon").GetString(),
            SfuLines.TypingRelay("general", null, "ghost"));
        Assert.Equal(serverLines.GetProperty("msgEditedReplay").GetString(),
            SfuLines.Chat("rene", 1789999999000, "edited words", 7, 41, deleted: false, editedMs: 1790000050000));
        Assert.DoesNotContain("edited_ms", SfuLines.Chat("rene", 1789999999000, "fresh", 7, 42));
    }

    [Fact]
    public void ServerLinesParseIntoTheGoldenEvents()
    {
        var fixture = Fixture();
        var serverLines = fixture.GetProperty("serverLines");
        var events = fixture.GetProperty("events");

        var ok = ControlLine.Parse(serverLines.GetProperty("ok").GetString()!);
        Assert.Equal("OK", ok.Verb);

        var err = ControlLine.Parse(serverLines.GetProperty("err").GetString()!);
        Assert.Equal("ERR", err.Verb);
        Assert.Equal(events.GetProperty("err").GetProperty("reason").GetString(),
            Uri.UnescapeDataString(err.Args["reason"]));

        var joined = ControlLine.Parse(serverLines.GetProperty("joined").GetString()!);
        Assert.Equal("JOINED", joined.Verb);
        Assert.Equal(events.GetProperty("joined").GetProperty("name").GetString(),
            Uri.UnescapeDataString(joined.Args["name"]));

        var msg = ControlLine.Parse(serverLines.GetProperty("msg").GetString()!);
        Assert.Equal("MSG", msg.Verb);
        Assert.Equal(events.GetProperty("msg").GetProperty("from").GetString(),
            Uri.UnescapeDataString(msg.Args["from"]));
        Assert.Equal(events.GetProperty("msg").GetProperty("tsMs").GetInt64(), long.Parse(msg.Args["ts"]));
        Assert.Equal(events.GetProperty("msg").GetProperty("text").GetString(),
            Uri.UnescapeDataString(msg.Args["text"]));

        var msgEdited = ControlLine.Parse(serverLines.GetProperty("msgEdited").GetString()!);
        Assert.Equal("MSGEDITED", msgEdited.Verb);
        Assert.Equal(events.GetProperty("msgEdited").GetProperty("msg").GetInt64(), long.Parse(msgEdited.Args["msg"]));
        Assert.Equal(events.GetProperty("msgEdited").GetProperty("user").GetInt64(), long.Parse(msgEdited.Args["user"]));
        Assert.Equal(events.GetProperty("msgEdited").GetProperty("name").GetString(),
            Uri.UnescapeDataString(msgEdited.Args["name"]));
        Assert.Equal(events.GetProperty("msgEdited").GetProperty("text").GetString(),
            Uri.UnescapeDataString(msgEdited.Args["text"]));
        Assert.Equal(events.GetProperty("msgEdited").GetProperty("editedMs").GetInt64(), long.Parse(msgEdited.Args["edited_ms"]));

        var typingRelay = ControlLine.Parse(serverLines.GetProperty("typingRelay").GetString()!);
        Assert.Equal("TYPING", typingRelay.Verb);
        Assert.Equal("general", Uri.UnescapeDataString(typingRelay.Args["room"]));
        Assert.Equal(events.GetProperty("typingRelay").GetProperty("user").GetInt64(), long.Parse(typingRelay.Args["user"]));
        Assert.Equal(events.GetProperty("typingRelay").GetProperty("name").GetString(),
            Uri.UnescapeDataString(typingRelay.Args["name"]));

        var typingAnon = ControlLine.Parse(serverLines.GetProperty("typingAnon").GetString()!);
        Assert.Equal("TYPING", typingAnon.Verb);
        Assert.False(typingAnon.Args.ContainsKey("user"), "anonymous relays carry no user=");
        Assert.Equal(events.GetProperty("typingAnon").GetProperty("name").GetString(),
            Uri.UnescapeDataString(typingAnon.Args["name"]));

        var msgEditedReplay = ControlLine.Parse(serverLines.GetProperty("msgEditedReplay").GetString()!);
        Assert.Equal("MSG", msgEditedReplay.Verb);
        Assert.Equal(events.GetProperty("msgEditedReplay").GetProperty("editedMs").GetInt64(),
            long.Parse(msgEditedReplay.Args["edited_ms"]));

        var viewers = ControlLine.Parse(serverLines.GetProperty("viewers").GetString()!);
        Assert.Equal("VIEWERS", viewers.Verb);
        Assert.Equal(events.GetProperty("viewers").GetProperty("sid").GetInt64(), long.Parse(viewers.Args["sid"]));
        Assert.Equal(events.GetProperty("viewers").GetProperty("count").GetInt64(), long.Parse(viewers.Args["count"]));

        var claimed = ControlLine.Parse(serverLines.GetProperty("claimed").GetString()!);
        Assert.Equal("CLAIMED", claimed.Verb);
        Assert.Equal(events.GetProperty("claimed").GetProperty("user").GetInt64(), long.Parse(claimed.Args["user"]));
        Assert.Equal(events.GetProperty("claimed").GetProperty("discrim").GetString(), claimed.Args["discrim"]);
        Assert.Equal(events.GetProperty("claimed").GetProperty("role").GetString(), claimed.Args["role"]);
        Assert.Equal(events.GetProperty("claimed").GetProperty("session").GetString(), claimed.Args["session"]);

        var joinedIdentity = ControlLine.Parse(serverLines.GetProperty("joinedIdentity").GetString()!);
        Assert.Equal("JOINED", joinedIdentity.Verb);
        Assert.Equal(events.GetProperty("joinedIdentity").GetProperty("user").GetInt64(),
            long.Parse(joinedIdentity.Args["user"]));
        Assert.Equal(events.GetProperty("joinedIdentity").GetProperty("discrim").GetString(),
            joinedIdentity.Args["discrim"]);

        // Bot join announcement (bot-api_20260924): additive bot=1 arg.
        var joinedBot = ControlLine.Parse(serverLines.GetProperty("joinedBot").GetString()!);
        Assert.Equal("JOINED", joinedBot.Verb);
        Assert.Equal("1", joinedBot.Args["bot"]);

        // Bot events (bot-api_20260924) — pinned in the same fixture the TS
        // golden test executes, per the dual-contract rule.
        var bot = ControlLine.Parse(serverLines.GetProperty("bot").GetString()!);
        Assert.Equal("BOT", bot.Verb);
        Assert.Equal(events.GetProperty("bot").GetProperty("id").GetInt64(), long.Parse(bot.Args["id"]));
        Assert.Equal(events.GetProperty("bot").GetProperty("name").GetString(),
            Uri.UnescapeDataString(bot.Args["name"]));
        Assert.Equal(events.GetProperty("bot").GetProperty("discrim").GetString(), bot.Args["discrim"]);
        Assert.Equal(events.GetProperty("bot").GetProperty("room").GetString(),
            Uri.UnescapeDataString(bot.Args["room"]));
        Assert.Equal(events.GetProperty("bot").GetProperty("token").GetString(), bot.Args["token"]);

        var botsCount = ControlLine.Parse(serverLines.GetProperty("bots").GetString()!);
        Assert.Equal("BOTS", botsCount.Verb);
        Assert.Equal(events.GetProperty("bots").GetProperty("count").GetInt64(),
            long.Parse(botsCount.Args["count"]));

        var botRow = ControlLine.Parse(serverLines.GetProperty("botRow").GetString()!);
        Assert.Equal("BOT_ROW", botRow.Verb);
        Assert.Equal(events.GetProperty("botRow").GetProperty("id").GetInt64(), long.Parse(botRow.Args["id"]));
        Assert.Equal(events.GetProperty("botRow").GetProperty("createdMs").GetInt64(),
            long.Parse(botRow.Args["created_ms"]));
        Assert.Equal(events.GetProperty("botRow").GetProperty("revoked").GetBoolean(),
            botRow.Args["revoked"] == "true");

        var msgUser = ControlLine.Parse(serverLines.GetProperty("msgUser").GetString()!);
        Assert.Equal("MSG", msgUser.Verb);
        Assert.Equal(events.GetProperty("msgUser").GetProperty("user").GetInt64(), long.Parse(msgUser.Args["user"]));

        // Recording events (m4-vod-selfhost_20260922).
        var recordingStarted = ControlLine.Parse(serverLines.GetProperty("recordingStarted").GetString()!);
        Assert.Equal("RECORDING", recordingStarted.Verb);
        Assert.Equal(events.GetProperty("recordingStarted").GetProperty("rec").GetInt64(),
            long.Parse(recordingStarted.Args["rec"]));
        Assert.Equal(events.GetProperty("recordingStarted").GetProperty("sid").GetInt64(),
            long.Parse(recordingStarted.Args["sid"]));
        Assert.Equal(events.GetProperty("recordingStarted").GetProperty("state").GetString(),
            recordingStarted.Args["state"]);

        var recordingsCount = ControlLine.Parse(serverLines.GetProperty("recordingsCount").GetString()!);
        Assert.Equal("RECORDINGS", recordingsCount.Verb);
        Assert.Equal(events.GetProperty("recordingsCount").GetProperty("count").GetInt64(),
            long.Parse(recordingsCount.Args["count"]));

        var recordingRow = ControlLine.Parse(serverLines.GetProperty("recordingRow").GetString()!);
        Assert.Equal("RECORDING_ROW", recordingRow.Verb);
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("room").GetString(),
            Uri.UnescapeDataString(recordingRow.Args["room"]));
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("publisher").GetString(),
            Uri.UnescapeDataString(recordingRow.Args["publisher"]));
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("startedMs").GetInt64(),
            long.Parse(recordingRow.Args["started_ms"]));
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("endedMs").GetInt64(),
            long.Parse(recordingRow.Args["ended_ms"]));
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("sizeBytes").GetInt64(),
            long.Parse(recordingRow.Args["size"]));
        Assert.Equal(events.GetProperty("recordingRow").GetProperty("state").GetString(),
            recordingRow.Args["state"]);

        // Clip events (vod-completion_20260923) — pinned in the same fixture
        // the TS golden test executes, per the dual-contract rule.
        var clipMinted = ControlLine.Parse(serverLines.GetProperty("clipMinted").GetString()!);
        Assert.Equal("CLIP", clipMinted.Verb);
        Assert.Equal(SfuLines.Clip(4, 1, "minted"), serverLines.GetProperty("clipMinted").GetString());
        Assert.Equal(events.GetProperty("clipMinted").GetProperty("clip").GetInt64(),
            long.Parse(clipMinted.Args["clip"]));
        Assert.Equal(events.GetProperty("clipMinted").GetProperty("rec").GetInt64(),
            long.Parse(clipMinted.Args["rec"]));
        Assert.Equal(events.GetProperty("clipMinted").GetProperty("state").GetString(),
            clipMinted.Args["state"]);

        var clipDeleted = ControlLine.Parse(serverLines.GetProperty("clipDeleted").GetString()!);
        Assert.Equal("CLIP", clipDeleted.Verb);
        Assert.Equal(SfuLines.Clip(4, 1, "deleted"), serverLines.GetProperty("clipDeleted").GetString());
        Assert.Equal(events.GetProperty("clipDeleted").GetProperty("state").GetString(),
            clipDeleted.Args["state"]);

        // Search verb + replies (message-search_20260923) — pinned in the
        // same fixture the TS golden test executes, per the dual-contract
        // rule. SearchRow's params are pre-escaped by contract.
        Assert.Equal(
            SfuLines.SearchRow(5, Uri.EscapeDataString("general"),
                Uri.EscapeDataString("alice"), 1690000000000, Uri.EscapeDataString("hello world")),
            serverLines.GetProperty("searchRow").GetString());
        var searchRow = ControlLine.Parse(serverLines.GetProperty("searchRow").GetString()!);
        Assert.Equal("SEARCH_ROW", searchRow.Verb);
        Assert.Equal(events.GetProperty("searchRow").GetProperty("msg").GetInt64(),
            long.Parse(searchRow.Args["msg"]));
        Assert.Equal(events.GetProperty("searchRow").GetProperty("room").GetString(),
            Uri.UnescapeDataString(searchRow.Args["room"]));
        Assert.Equal(events.GetProperty("searchRow").GetProperty("from").GetString(),
            Uri.UnescapeDataString(searchRow.Args["from"]));
        Assert.Equal(events.GetProperty("searchRow").GetProperty("tsMs").GetInt64(),
            long.Parse(searchRow.Args["ts"]));
        Assert.Equal(events.GetProperty("searchRow").GetProperty("text").GetString(),
            Uri.UnescapeDataString(searchRow.Args["text"]));

        var searched = ControlLine.Parse(serverLines.GetProperty("searched").GetString()!);
        Assert.Equal("SEARCHED", searched.Verb);
        Assert.Equal(SfuLines.Searched(1), serverLines.GetProperty("searched").GetString());
        Assert.Equal(events.GetProperty("searched").GetProperty("count").GetInt64(),
            long.Parse(searched.Args["count"]));

        // Reactions (reactions_20260929) — pinned in the same fixture the
        // TS golden test executes, per the dual-contract rule.
        var reacted = ControlLine.Parse(serverLines.GetProperty("reacted").GetString()!);
        Assert.Equal("REACTED", reacted.Verb);
        Assert.Equal(events.GetProperty("reacted").GetProperty("msg").GetInt64(),
            long.Parse(reacted.Args["msg"]));
        Assert.Equal(events.GetProperty("reacted").GetProperty("user").GetInt64(),
            long.Parse(reacted.Args["user"]));
        Assert.Equal(events.GetProperty("reacted").GetProperty("name").GetString(),
            Uri.UnescapeDataString(reacted.Args["name"]));
        Assert.Equal(events.GetProperty("reacted").GetProperty("emoji").GetString(),
            Uri.UnescapeDataString(reacted.Args["emoji"]));
        Assert.Equal(events.GetProperty("reacted").GetProperty("count").GetInt64(),
            long.Parse(reacted.Args["count"]));

        var unreacted = ControlLine.Parse(serverLines.GetProperty("unreacted").GetString()!);
        Assert.Equal("UNREACTED", unreacted.Verb);
        Assert.Equal(events.GetProperty("unreacted").GetProperty("msg").GetInt64(),
            long.Parse(unreacted.Args["msg"]));
        Assert.Equal(events.GetProperty("unreacted").GetProperty("name").GetString(),
            Uri.UnescapeDataString(unreacted.Args["name"]));
        Assert.Equal(events.GetProperty("unreacted").GetProperty("count").GetInt64(),
            long.Parse(unreacted.Args["count"]));

        var reactionsRow = ControlLine.Parse(serverLines.GetProperty("reactionsRow").GetString()!);
        Assert.Equal("REACTIONS", reactionsRow.Verb);
        Assert.Equal(events.GetProperty("reactionsRow").GetProperty("msg").GetInt64(),
            long.Parse(reactionsRow.Args["msg"]));
        Assert.Equal(events.GetProperty("reactionsRow").GetProperty("emoji").GetString(),
            Uri.UnescapeDataString(reactionsRow.Args["emoji"]));
        Assert.Equal("rene,bob",
            Uri.UnescapeDataString(reactionsRow.Args["names"]));

        // Channel permissions (channel-permissions_20260923) — pinned in the
        // same fixture the TS golden test executes, per the dual-contract rule.
        Assert.Equal(SfuLines.SettingsReply("general", "moderator", "member", "admin", 5),
            serverLines.GetProperty("settingsReply").GetString());
        var settingsReply = ControlLine.Parse(serverLines.GetProperty("settingsReply").GetString()!);
        Assert.Equal("SETTINGS", settingsReply.Verb);
        Assert.Equal(events.GetProperty("settingsReply").GetProperty("room").GetString(),
            Uri.UnescapeDataString(settingsReply.Args["room"]));
        Assert.Equal(events.GetProperty("settingsReply").GetProperty("postMin").GetString(),
            settingsReply.Args["post_min"]);
        Assert.Equal(events.GetProperty("settingsReply").GetProperty("voiceMin").GetString(),
            settingsReply.Args["voice_min"]);
        Assert.Equal(events.GetProperty("settingsReply").GetProperty("you").GetString(),
            settingsReply.Args["you"]);

        Assert.Equal(SfuLines.RoomRoleLine("general", 2, "moderator"),
            serverLines.GetProperty("roomRoleBcast").GetString());
        var roomRoleBcast = ControlLine.Parse(serverLines.GetProperty("roomRoleBcast").GetString()!);
        Assert.Equal("ROOM_ROLE", roomRoleBcast.Verb);
        Assert.Equal(events.GetProperty("roomRoleBcast").GetProperty("user").GetInt64(),
            long.Parse(roomRoleBcast.Args["user"]));
        Assert.Equal(events.GetProperty("roomRoleBcast").GetProperty("role").GetString(),
            roomRoleBcast.Args["role"]);

        Assert.Equal(SfuLines.RoomRolesCount(1), serverLines.GetProperty("roomRolesCount").GetString());
        Assert.Equal(SfuLines.RoomRoleRow(2, Uri.EscapeDataString("alice"), "moderator"),
            serverLines.GetProperty("roomRoleRow").GetString());
        var roomRoleRow = ControlLine.Parse(serverLines.GetProperty("roomRoleRow").GetString()!);
        Assert.Equal("ROOM_ROLE_ROW", roomRoleRow.Verb);
        Assert.Equal(events.GetProperty("roomRoleRow").GetProperty("name").GetString(),
            Uri.UnescapeDataString(roomRoleRow.Args["name"]));
        Assert.Equal(events.GetProperty("roomRoleRow").GetProperty("role").GetString(),
            roomRoleRow.Args["role"]);
    }

    [Fact]
    public void ModerationLinesMatchTheGoldenGrammar()
    {
        var fixture = Fixture();
        var serverLines = fixture.GetProperty("serverLines");

        var kicked = ControlLine.Parse(serverLines.GetProperty("kicked").GetString()!);
        Assert.Equal("KICKED", kicked.Verb);
        Assert.Equal("general", Uri.UnescapeDataString(kicked.Args["room"]));
        Assert.Equal("7", kicked.Args["user"]);
        Assert.Equal("rene#0001", Uri.UnescapeDataString(kicked.Args["by"]));

        var bans = ControlLine.Parse(serverLines.GetProperty("bans").GetString()!);
        Assert.Equal("BANS", bans.Verb);
        Assert.Equal(2, int.Parse(bans.Args["count"]));

        var row = ControlLine.Parse(serverLines.GetProperty("banRow").GetString()!);
        Assert.Equal("BAN_ROW", row.Verb);
        Assert.Equal("7", row.Args["user"]);
        Assert.Equal("spam", Uri.UnescapeDataString(row.Args["reason"]));
        Assert.Equal(9999999999999, long.Parse(row.Args["expires_ms"]));
        Assert.Equal("rene#0001", Uri.UnescapeDataString(row.Args["created_by"]));
        var plain = ControlLine.Parse(serverLines.GetProperty("banRowPlain").GetString()!);
        Assert.False(plain.Args.ContainsKey("reason"));

        var msgdel = ControlLine.Parse(serverLines.GetProperty("msgdelLine").GetString()!);
        Assert.Equal("MSGDEL", msgdel.Verb);
        Assert.Equal(12, int.Parse(msgdel.Args["msg"]));

        var role = ControlLine.Parse(serverLines.GetProperty("roleLine").GetString()!);
        Assert.Equal("ROLE", role.Verb);
        Assert.Equal(7, int.Parse(role.Args["user"]));
        Assert.Equal("moderator", role.Args["role"]);

        var ban = ControlLine.Parse(fixture.GetProperty("lines").GetProperty("ban").GetString()!);
        Assert.Equal("BAN", ban.Verb);
        Assert.Equal("general", Uri.UnescapeDataString(ban.Args["room"]));
        Assert.Equal(9999999999999, long.Parse(ban.Args["expires_ms"]));
        Assert.Equal("spam", Uri.UnescapeDataString(ban.Args["reason"]));
    }

    [Fact]
    public void ChannelLifecycleGrammarIsPinned()
    {
        var fixture = Fixture();
        var serverLines = fixture.GetProperty("serverLines");
        var lines = fixture.GetProperty("lines");

        // Builders match the fixture strings exactly (both-sides rule).
        Assert.Equal(serverLines.GetProperty("channels").GetString(),
            SfuLines.ChannelsReply(3));
        Assert.Equal(serverLines.GetProperty("channelRow").GetString(),
            SfuLines.ChannelRow("projects", "text", "ship stuff", 2, "Work", 0,
                anonymous: true, discoverable: true, archived: false));
        Assert.Equal(serverLines.GetProperty("channelRowArchived").GetString(),
            SfuLines.ChannelRow("projects", "text", null, 2, null, -1,
                anonymous: true, discoverable: false, archived: true));
        Assert.Equal(serverLines.GetProperty("channel").GetString(),
            SfuLines.ChannelEvent("dev", "voice", null, 3, "Work", 1,
                anonymous: false, discoverable: true, archived: false));

        // Cluster HOME (clustering_20260930) — the reserved verb is now
        // live: emitted on JOIN of a foreign-owned room. room is escaped;
        // the node URL rides raw (the client uses it verbatim and never
        // URL-decodes node=).
        Assert.Equal(serverLines.GetProperty("home").GetString(),
            SfuLines.Home("general", "https://b.example:8443"));

        // The fixture's client verbs parse with the expected args.
        var create = ControlLine.Parse(lines.GetProperty("channelCreate").GetString()!);
        Assert.Equal("CHANNEL_CREATE", create.Verb);
        Assert.Equal("projects", Uri.UnescapeDataString(create.Args["name"]));
        Assert.Equal("text", create.Args["kind"]);
        Assert.Equal("ship stuff", Uri.UnescapeDataString(create.Args["topic"]));
        Assert.Equal("Work", Uri.UnescapeDataString(create.Args["category"]));

        var update = ControlLine.Parse(lines.GetProperty("channelUpdate").GetString()!);
        Assert.Equal("CHANNEL_UPDATE", update.Verb);
        Assert.Equal("dev", Uri.UnescapeDataString(update.Args["new_name"]));
        Assert.Equal("", update.Args["topic"]); // empty value clears the topic

        Assert.Equal("LEAVE", ControlLine.Parse(lines.GetProperty("leaveVerb").GetString()!).Verb);

        // Row grammar: catpos always carried, archived 0|1.
        var row = ControlLine.Parse(serverLines.GetProperty("channelRowArchived").GetString()!);
        Assert.Equal("CHANNEL_ROW", row.Verb);
        Assert.False(row.Args.ContainsKey("topic"));
        Assert.False(row.Args.ContainsKey("category"));
        Assert.Equal("-1", row.Args["catpos"]);
        Assert.Equal("1", row.Args["archived"]);
    }
}
