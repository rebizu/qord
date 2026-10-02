using Qord.Sfu.Storage;

namespace Qord.Sfu.Auth;

/// <summary>The /auth HTTP surface (oidc-signup_20260922): /auth/methods is
/// mapped in every deployment (an empty provider list when OIDC is off) so
/// the client UI is stable; login + callback exist only when the provider is
/// enabled. The callback hands back the raw session token in the redirect
/// fragment of the client complete page — fragments never reach server logs,
/// and the client stores it like any invite-claimed session.</summary>
public static class OidcEndpoints
{
    public const string MethodsPath = "/auth/methods";
    public const string LoginPath = "/auth/oidc/login";
    public const string CallbackPath = "/auth/oidc/callback";
    public const string CompletePath = "/auth/oidc/complete.html";

    public static void MapOidcAuth(this WebApplication app, OidcOptions? oidc, IIdentityStores identity)
    {
        app.MapGet(MethodsPath, () => Results.Json(new
        {
            providers = oidc is { Enabled: true }
                ? new object[] { new { id = OidcService.Provider, label = oidc.Label, url = LoginPath } }
                : Array.Empty<object>(),
            // Fresh-install setup (fresh-install-setup_20261001): false only
            // when the bootstrap token is still redeemable — the login screen
            // shows its claim card on exactly this signal. Additive; no
            // token material ever crosses this endpoint.
            hasOwner = !identity.Bootstrap.IsClaimable(),
        }));

        if (oidc is not { Enabled: true })
            return;

        var service = new OidcService(oidc, identity);

        app.MapGet(LoginPath, async (HttpContext context, string? opener) =>
        {
            try
            {
                return Results.Redirect(await service.BuildAuthorizeUrlAsync(CallbackUrl(context), opener));
            }
            catch (OidcHandshakeException e)
            {
                return Results.Text(e.Message, statusCode: e.StatusCode);
            }
        });

        app.MapGet(CallbackPath, async (HttpContext context, string? code, string? state) =>
        {
            try
            {
                var result = await service.HandleCallbackAsync(code, state, CallbackUrl(context));
                // Popup mode (federation-client_20260928): the opener rides
                // the fragment so the consent page can postMessage the
                // session to exactly that origin — never `*`, never stored
                // on this deployment's behalf without a click.
                return Results.Redirect(result.Opener is null
                    ? $"{CompletePath}#session={result.Session}"
                    : $"{CompletePath}#session={result.Session}&popup=1&opener={Uri.EscapeDataString(result.Opener)}");
            }
            catch (OidcHandshakeException e)
            {
                return Results.Text(e.Message, statusCode: e.StatusCode);
            }
        });
    }

    /// <summary>The public callback URL for the running deployment, derived
    /// from the request host (documented: tunnels/local-HTTPS must preserve
    /// the Host header).</summary>
    private static string CallbackUrl(HttpContext context) =>
        $"{context.Request.Scheme}://{context.Request.Host.Value}{CallbackPath}";
}
