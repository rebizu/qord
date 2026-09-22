using Microsoft.Extensions.Configuration;

namespace Qord.Sfu.Auth;

/// <summary>
/// Auth:Oidc binding (oidc-signup_20260922): the generic OIDC provider
/// configuration, Google being the documented preset. The provider is off
/// unless Enabled and a complete, parseable issuer/client-credential set is
/// present — missing or invalid config logs a warning and leaves it off, it
/// never crashes the server. ClientSecret is config-only and never leaves
/// the server process.
/// </summary>
public sealed class OidcOptions
{
    public const string SectionName = "Auth:Oidc";

    public bool Enabled { get; private set; }
    public string Issuer { get; private set; } = "";
    public string ClientId { get; private set; } = "";
    public string ClientSecret { get; private set; } = "";

    /// <summary>Display name for the login button; defaults to the issuer
    /// host when not configured.</summary>
    public string Label { get; private set; } = "";

    /// <summary>Binds the Auth:Oidc section, applying the off-unless-valid
    /// rule. <paramref name="warn"/> receives the disable reasons (Program.cs
    /// wires it to the logger); never throws.</summary>
    public static OidcOptions FromConfiguration(IConfiguration? configuration, Action<string>? warn = null)
    {
        var options = new OidcOptions();
        var section = configuration?.GetSection(SectionName);
        if (section is null || !section.Exists())
            return options;

        if (!section.GetValue("Enabled", false))
            return options;

        var issuer = section["Issuer"];
        var clientId = section["ClientId"];
        var clientSecret = section["ClientSecret"];
        if (string.IsNullOrWhiteSpace(issuer) || string.IsNullOrWhiteSpace(clientId)
            || string.IsNullOrWhiteSpace(clientSecret))
        {
            warn?.Invoke("Auth:Oidc is enabled but Issuer/ClientId/ClientSecret is incomplete — provider stays off.");
            return options;
        }

        if (!Uri.TryCreate(issuer, UriKind.Absolute, out var issuerUri)
            || issuerUri.Scheme is not ("http" or "https"))
        {
            warn?.Invoke($"Auth:Oidc Issuer '{issuer}' is not an absolute http(s) URL — provider stays off.");
            return options;
        }

        options.Enabled = true;
        options.Issuer = issuer;
        options.ClientId = clientId;
        options.ClientSecret = clientSecret;
        options.Label = section["Label"] is { Length: > 0 } label ? label : issuerUri.Host;
        return options;
    }
}
