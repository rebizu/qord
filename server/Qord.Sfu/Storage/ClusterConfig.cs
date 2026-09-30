namespace Qord.Sfu.Storage;

/// <summary>This process's cluster mode (clustering_20260930). Null means
/// single-node: today's behavior byte-for-byte, whatever the provider.
/// Activation is env-driven: QORD_NODE_ID turns clustering on, and it
/// requires a server provider — a SQLite file cannot be shared between
/// nodes, so that combination is a startup ERR, not a warning.</summary>
public sealed record ClusterConfig(string NodeId, string PublicUrl)
{
    /// <summary>Resolves cluster mode from the environment. QORD_PUBLIC_URL
    /// is what clients receive in HOME lines; it defaults to the first
    /// bound QORD_URLS address (tunnels/proxies must set it explicitly —
    /// the URL has to be client-reachable). <paramref name="error"/> is
    /// the startup-ERR text for the sqlite + node-id combination.</summary>
    public static ClusterConfig? Resolve(string dbProvider, string? nodeId,
        string? publicUrl, string? urls, out string? error)
    {
        error = null;
        var id = nodeId?.Trim();
        if (string.IsNullOrEmpty(id))
            return null; // single-node no-op, even on a server provider
        if (dbProvider == "sqlite")
        {
            error = "QORD_NODE_ID requires QORD_DB_PROVIDER=postgres|mysql — " +
                    "a SQLite file cannot be shared between cluster nodes";
            return null;
        }

        var url = publicUrl?.Trim();
        if (string.IsNullOrEmpty(url))
        {
            url = urls?
                .Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .FirstOrDefault();
        }
        if (string.IsNullOrEmpty(url))
            url = "http://127.0.0.1:8080"; // the QORD_URLS default Program.cs binds
        return new ClusterConfig(id, url);
    }
}
