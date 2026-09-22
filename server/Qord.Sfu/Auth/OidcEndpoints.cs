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

    public static void MapOidcAuth(this WebApplication app, OidcOptions? oidc, IdentityStores identity)
    {
        app.MapGet(MethodsPath, () => Results.Json(new
        {
            providers = oidc is { Enabled: true }
                ? new object[] { new { id = OidcService.Provider, label = oidc.Label, url = LoginPath } }
                : Array.Empty<object>(),
        }));

        if (oidc is not { Enabled: true })
            return;

        var service = new OidcService(oidc, identity);

        app.MapGet(LoginPath, async (HttpContext context) =>
        {
            try
            {
                return Results.Redirect(await service.BuildAuthorizeUrlAsync(CallbackUrl(context)));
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
                var session = await service.HandleCallbackAsync(code, state, CallbackUrl(context));
                return Results.Redirect($"{CompletePath}#session={session}");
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
