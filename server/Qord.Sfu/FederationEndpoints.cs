using System.Text.Json;
using Microsoft.Net.Http.Headers;

namespace Qord.Sfu;

/// <summary>Federation HTTP surface (federation-client_20260928): the
/// /.well-known/qord.json manifest (always mapped) and the /join/{token}
/// static deep-link page (no auth; renders the server identity and hands
/// the token to the web app), plus wildcard CORS scoped to token-bearing
/// API endpoints — every auth surface is a bearer token carried in the
/// request itself, so there is nothing ambient (cookies, origin rules)
/// to leak by allowing any qord page to call in.</summary>
public static class FederationEndpoints
{
    public const string ManifestPath = "/.well-known/qord.json";

    public const string JoinPath = "/join/{token}";

    /// <summary>Path prefixes where cross-origin browser calls are expected:
    /// the manifest itself plus every endpoint that authenticates with a
    /// token carried in the request. Static shells (/c, /edit), the web
    /// dist and /ws stay outside the scope.</summary>
    private static readonly PathString[] CorsPrefixes =
    {
        ManifestPath,
        "/auth/methods",
        "/auth/oidc/login",
        "/auth/oidc/callback",
        "/recordings",
        "/clips",
        "/edits",
        "/bots",
        "/u",
        "/uploads",
        "/rooms",
    };

    public static void MapFederation(this WebApplication app, FederationOptions federation)
    {
        app.MapGet(ManifestPath, () => Results.Json(ManifestBody(federation)));

        app.MapGet(JoinPath, (string token) =>
            Results.Content(JoinPage(federation, token), "text/html; charset=utf-8"));
    }

    /// <summary>Wildcard CORS on the token-bearing scope only: preflights
    /// are answered directly (204), real requests get the header and
    /// continue down the pipeline untouched.</summary>
    public static void UseFederationCors(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            if (IsCorsScope(context.Request.Path))
            {
                context.Response.Headers[HeaderNames.AccessControlAllowOrigin] = "*";
                if (HttpMethods.IsOptions(context.Request.Method) &&
                    context.Request.Headers.ContainsKey(HeaderNames.AccessControlRequestMethod))
                {
                    context.Response.Headers[HeaderNames.AccessControlAllowMethods] =
                        "GET, HEAD, POST, PUT, DELETE, OPTIONS";
                    var requestedHeaders =
                        context.Request.Headers[HeaderNames.AccessControlRequestHeaders].ToString();
                    if (requestedHeaders.Length > 0)
                        context.Response.Headers[HeaderNames.AccessControlAllowHeaders] = requestedHeaders;
                    context.Response.Headers[HeaderNames.AccessControlMaxAge] = "600";
                    context.Response.StatusCode = StatusCodes.Status204NoContent;
                    return;
                }
            }

            await next(context);
        });
    }

    private static bool IsCorsScope(PathString path)
    {
        foreach (var prefix in CorsPrefixes)
        {
            if (path.StartsWithSegments(prefix))
                return true;
        }

        return false;
    }

    private static Dictionary<string, object> ManifestBody(FederationOptions federation)
    {
        var body = new Dictionary<string, object> { ["server"] = "qord", ["name"] = federation.Name };
        if (federation.Description is not null)
            body["description"] = federation.Description;
        if (federation.Icon is not null)
            body["icon"] = federation.Icon;
        return body;
    }

    /// <summary>The deep-link page: shows the server name/icon and hands the
    /// invite off to the web app via ?join= (the login screen consumes it).
    /// Pure handoff — the token is validated by CLAIM/AUTH, never here, so
    /// every token shape renders.</summary>
    private static string JoinPage(FederationOptions federation, string token)
    {
        var tokenJs = JsonSerializer.Serialize(token);
        var tokenHtml = System.Net.WebUtility.HtmlEncode(token);
        var nameHtml = System.Net.WebUtility.HtmlEncode(federation.Name);
        var icon = federation.Icon is null
            ? ""
            : $"\n  <img src=\"{System.Net.WebUtility.HtmlEncode(federation.Icon)}\" alt=\"\">";
        var description = federation.Description is null
            ? ""
            : $"\n  <p>{System.Net.WebUtility.HtmlEncode(federation.Description)}</p>";

        return $$"""
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Join {{nameHtml}} — qord</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
         background: #14171c; color: #e8eaed; font: 15px/1.5 system-ui, sans-serif; }
  main { text-align: center; display: flex; flex-direction: column;
         gap: 8px; align-items: center; padding: 24px; }
  img { width: 72px; height: 72px; border-radius: 14px; }
  h1 { margin: 0; font-size: 24px; letter-spacing: 0.02em; }
  .mark { color: #5cabff; }
  p { margin: 0; color: #9aa0a6; font-size: 13px; }
  code { color: #b7bcc2; font-size: 12px; word-break: break-all; }
</style>
</head>
<body>
<main>{{icon}}{{description}}
  <h1><span class="mark">qord</span> · {{nameHtml}}</h1>
  <p>your invite</p>
  <code>{{tokenHtml}}</code>
</main>
<script>location.replace('/?join=' + encodeURIComponent({{tokenJs}}));</script>
</body>
</html>
""";
    }
}
