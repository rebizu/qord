using Qord.Sfu.Auth;

namespace Qord.Sfu.Storage;

/// <summary>The store family composed for one database — everything
/// SfuApp/WebSocketSession/HTTP endpoints consume, plus the factory itself
/// for managers (recordings/clips) that need it.</summary>
public sealed record StorageSet(
    IDbConnectionFactory Db,
    ITokenStore Tokens,
    IChatStore Chat,
    IReactionStore Reactions,
    IIdentityStores Identity,
    IRoomAccessStore RoomAccess,
    IEditStore Edits,
    IRecordingStore Recordings,
    IClipStore Clips,
    IUploadStore Uploads,
    IChannelStore Channels,
    IAuditStore Audit,
    /// <summary>Cluster coordination (clustering_20260930) — null for
    /// SQLite (single-node by construction; a shared file is impossible).
    /// Activation is still gated by ClusterConfig (QORD_NODE_ID).</summary>
    IClusterStore? Cluster = null);

/// <summary>Picks the store family for a connection factory
/// (storage-providers_20260929). Program.cs and SfuHost compose once;
/// adding a provider means adding a family here.</summary>
public static class StorageFamilies
{
    public static StorageSet Compose(IDbConnectionFactory db) => db switch
    {
        QordDb => new(db,
            new SqliteTokenStore(db),
            new SqliteChatStore(db),
            new SqliteReactionStore(db),
            new IdentityStores(db),
            new SqliteRoomAccessStore(db),
            new SqliteEditStore(db),
            new SqliteRecordingStore(db),
            new SqliteClipStore(db),
            new SqliteUploadStore(db),
            new SqliteChannelStore(db),
            new SqliteAuditStore(db)),
        PgDb => new(db,
            new PgTokenStore(db),
            new PgChatStore(db),
            new PgReactionStore(db),
            new PgIdentityStores(db),
            new PgRoomAccessStore(db),
            new PgEditStore(db),
            new PgRecordingStore(db),
            new PgClipStore(db),
            new PgUploadStore(db),
            new PgChannelStore(db),
            new PgAuditStore(db),
            Cluster: new PgClusterStore(db)),
        MyDb => new(db,
            new MyTokenStore(db),
            new MyChatStore(db),
            new MyReactionStore(db),
            new MyIdentityStores(db),
            new MyRoomAccessStore(db),
            new MyEditStore(db),
            new MyRecordingStore(db),
            new MyClipStore(db),
            new MyUploadStore(db),
            new MyChannelStore(db),
            new MyAuditStore(db),
            Cluster: new MyClusterStore(db)),
        _ => throw new InvalidOperationException(
            $"no storage family registered for {db.GetType().Name}"),
    };
}
