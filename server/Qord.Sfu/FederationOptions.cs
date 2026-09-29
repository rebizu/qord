namespace Qord.Sfu;

/// <summary>Public server identity advertised in /.well-known/qord.json
/// (federation-client_20260928): operators name a deployment via
/// Server:Name/Description/Icon config; everything defaults so the manifest
/// is always mapped and always valid.</summary>
public sealed class FederationOptions
{
    public string Name { get; init; } = "qord";

    public string? Description { get; init; }

    public string? Icon { get; init; }

    public static FederationOptions FromConfiguration(IConfiguration configuration) => new()
    {
        Name = configuration.GetValue("Server:Name", "qord")!,
        Description = configuration.GetValue<string?>("Server:Description"),
        Icon = configuration.GetValue<string?>("Server:Icon"),
    };
}
