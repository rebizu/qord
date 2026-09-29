using Dapper;
using Microsoft.Data.Sqlite;
using Xunit;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Tests;

// First-boot import (storage-providers_20260929 Phase 5): a populated
// SQLite database copies into an empty provider target — ids preserved,
// sessions still resolve, history/reactions intact; a non-empty target
// refuses; the source file is never modified. The core path runs
// sqlite→sqlite (no docker needed); the provider targets pin the same
// contract in PostgresParityTests/MySqlParityTests.
public class SqliteImportTests : IDisposable
{
    private readonly string _sourcePath = Path.Combine(Path.GetTempPath(), $"qord-src-{Guid.NewGuid():N}.db");
    private readonly string _targetPath = Path.Combine(Path.GetTempPath(), $"qord-tgt-{Guid.NewGuid():N}.db");

    [Fact]
    public async Task ImportCopiesAllTablesAndPreservesIdentity()
    {
        // Populate the source through the real stores: account + session,
        // attributed chat, a reaction, invites, a recording + clip row.
        var source = new QordDb(_sourcePath);
        var sUsers = new SqliteUserStore(source);
        var sSessions = new SqliteSessionStore(source);
        var sInvites = new SqliteInviteStore(source);
        var sChat = new SqliteChatStore(source);
        var sRecordings = new SqliteRecordingStore(source);
        var sClips = new SqliteClipStore(source);
        var sReactions = new SqliteReactionStore(source);
        var sEdits = new SqliteEditStore(source);

        var user = sUsers.Create("rene", UserRoles.Owner);
        sUsers.AddMembership(user.Id, "general");
        var sessionToken = sSessions.Issue(user.Id);
        sInvites.Mint("general", maxUses: 5);
        var msgId = await sChat.AppendAsync("general", "rene", user.Id, "imported hello", 42);
        sReactions.React(msgId, user.Id, "❤️", createdMs: 43);
        var rec = sRecordings.Insert("general", sid: 3, publisher: user.Id, filePath: "/data/rec.qov", startedMs: 1);
        sRecordings.Complete(rec.Id, sizeBytes: 99, endedMs: 50);
        sClips.Insert("general", rec.Id, user.Id, "ABCD2345", "/data/clip.qov", 10, 1000, 51);
        sEdits.Create("general", user.Id, "cut", "{\"v\":1}");
        var sourceBytes = await File.ReadAllBytesAsync(_sourcePath);

        var imported = SqliteImporter.Import(new QordDb(_targetPath), _sourcePath);
        Assert.True(imported >= 8);

        // The source file is untouched.
        Assert.Equal(sourceBytes, await File.ReadAllBytesAsync(_sourcePath));

        // The target answers with the imported identities and content.
        var target = new QordDb(_targetPath);
        Assert.Equal(user.Id, new SqliteSessionStore(target).Resolve(sessionToken));
        Assert.Equal("rene", new SqliteUserStore(target).Find(user.Id)!.Name);
        Assert.True(new SqliteUserStore(target).IsMember(user.Id, "general"));
        Assert.Single(new SqliteInviteStore(target).List());
        var history = await new SqliteChatStore(target).RecentAsync("general", 10);
        Assert.Single(history);
        Assert.Equal("imported hello", history[0].Text);
        Assert.Equal(msgId, history[0].Id);
        Assert.Equal(1, new SqliteReactionStore(target).Summaries(msgId)[0].Count);
        var done = new SqliteRecordingStore(target).Find(rec.Id)!;
        Assert.Equal("completed", done.State);
        Assert.Equal(99, done.SizeBytes);
        Assert.NotNull(new SqliteClipStore(target).FindByShareId("ABCD2345"));
        Assert.Equal("cut", new SqliteEditStore(target).List("general")[0].Title);

        // New writes land past the imported ids (sequence realignment).
        var fresh = new SqliteUserStore(target).Create("post-import", UserRoles.Member);
        Assert.True(fresh.Id > user.Id);
    }

    [Fact]
    public void ImportRefusesNonEmptyTarget()
    {
        var _ = new QordDb(_sourcePath); // a valid source file
        new SqliteUserStore(_targetPath).Create("occupant", UserRoles.Member); // non-empty target

        var ex = Assert.Throws<InvalidOperationException>(() =>
            SqliteImporter.Import(new QordDb(_targetPath), _sourcePath));
        Assert.Contains("not empty", ex.Message);
    }

    [Fact]
    public void ImportRefusesMissingSource()
    {
        var target = new QordDb(_targetPath);
        Assert.Throws<InvalidOperationException>(() =>
            SqliteImporter.Import(target, Path.Combine(Path.GetTempPath(), $"missing-{Guid.NewGuid():N}.db")));
    }

    public void Dispose()
    {
        foreach (var path in new[] { _sourcePath, _targetPath })
        {
            try
            {
                SqliteConnection.ClearAllPools();
                File.Delete(path);
            }
            catch (IOException)
            {
            }
        }
    }
}
