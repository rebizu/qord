using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Qord.Sfu.Tests;

/// <summary>In-process OIDC provider for loopback tests (oidc-signup_20260922
/// phase 2): a real HTTP server (Kestrel, dynamic port) implementing the
/// discovery document, an auto-consenting authorization endpoint, the
/// code-exchange token endpoint and an RS256 JWKS. Arm each login with
/// PrepareLogin to pin the claims the next authorization code carries — the
/// claims ride the code, exactly like a real provider binds a consented
/// session to the code it redirects with.</summary>
public sealed class StubOidcProvider : IAsyncDisposable
{
    /// <summary>The claims the stub will bind into the next code's id_token.
    /// A null Nonce means "echo the authorize request's nonce" — a real
    /// provider always echoes it; an explicit value injects a mismatch for
    /// fault-injection tests.</summary>
    public sealed record Claims(string Sub, string Email, bool EmailVerified, string Name, string? Nonce);

    private sealed record PendingCode(Claims Claims, string RedirectUri, string ClientId);

    private const string Kid = "stub-signing-key";

    private readonly RSA _key = RSA.Create(2048);
    private readonly Dictionary<string, PendingCode> _codes = new();
    private Claims? _armed;
    private WebApplication? _app;

    public string Issuer { get; private set; } = "";
    public string ClientId => "stub-client";
    public string ClientSecret => "stub-secret";

    public async Task<string> StartAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var app = builder.Build();

        app.MapGet("/.well-known/openid-configuration", () => Results.Json(new
        {
            issuer = Issuer,
            authorization_endpoint = $"{Issuer}/authorize",
            token_endpoint = $"{Issuer}/token",
            jwks_uri = $"{Issuer}/.well-known/jwks.json",
            id_token_signing_alg_values_supported = new[] { "RS256" },
        }));

        app.MapGet("/.well-known/jwks.json", () => Results.Json(new
        {
            keys = new[] { PublicJwk() },
        }));

        app.MapGet("/authorize", (HttpRequest request) =>
        {
            var armed = _armed ?? throw new InvalidOperationException("PrepareLogin was not called");
            _armed = null;
            var claims = armed.Nonce is null
                ? armed with { Nonce = request.Query["nonce"].ToString() }
                : armed;
            var code = "code_" + Guid.NewGuid().ToString("N");
            _codes[code] = new PendingCode(claims,
                request.Query["redirect_uri"].ToString(),
                request.Query["client_id"].ToString());
            var location = QueryHelpers.AddQueryString(
                request.Query["redirect_uri"].ToString(),
                new Dictionary<string, string?>
                {
                    ["code"] = code,
                    ["state"] = request.Query["state"].ToString(),
                });
            return Results.Redirect(location);
        });

        app.MapPost("/token", async (HttpRequest request) =>
        {
            var form = await request.ReadFormAsync();
            if (form["grant_type"] != "authorization_code")
                return Results.BadRequest(new { error = "unsupported_grant_type" });
            if (form["client_id"] != ClientId || form["client_secret"] != ClientSecret)
                return Results.BadRequest(new { error = "invalid_client" });
            var code = form["code"].ToString();
            if (!_codes.Remove(code, out var pending))
                return Results.BadRequest(new { error = "invalid_grant" });
            if (form["redirect_uri"] != pending.RedirectUri)
                return Results.BadRequest(new { error = "invalid_grant" });

            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            return Results.Json(new
            {
                access_token = "stub-access-token",
                token_type = "Bearer",
                expires_in = 300,
                id_token = SignJwt(new Dictionary<string, object?>
                {
                    ["iss"] = Issuer,
                    ["sub"] = pending.Claims.Sub,
                    ["aud"] = pending.ClientId,
                    ["nonce"] = pending.Claims.Nonce,
                    ["email"] = pending.Claims.Email,
                    ["email_verified"] = pending.Claims.EmailVerified,
                    ["name"] = pending.Claims.Name,
                    ["iat"] = now,
                    ["exp"] = now + 300,
                }),
            });
        });

        await app.StartAsync();
        Issuer = app.Urls.First();
        _app = app;
        return Issuer;
    }

    /// <summary>Arms the next /authorize hit to mint a code with these claims.</summary>
    public void PrepareLogin(Claims claims) => _armed = claims;

    private object PublicJwk()
    {
        var parameters = _key.ExportParameters(false);
        return new
        {
            kty = "RSA",
            use = "sig",
            alg = "RS256",
            kid = Kid,
            n = B64Url(parameters.Modulus!),
            e = B64Url(parameters.Exponent!),
        };
    }

    private string SignJwt(IReadOnlyDictionary<string, object?> payload)
    {
        var header = new Dictionary<string, string> { ["alg"] = "RS256", ["typ"] = "JWT", ["kid"] = Kid };
        var signingInput = $"{B64Url(JsonSerializer.SerializeToUtf8Bytes(header))}."
            + B64Url(JsonSerializer.SerializeToUtf8Bytes(payload));
        var signature = _key.SignData(Encoding.ASCII.GetBytes(signingInput),
            HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        return $"{signingInput}.{B64Url(signature)}";
    }

    internal static string B64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public async ValueTask DisposeAsync()
    {
        if (_app is not null)
        {
            await _app.StopAsync();
            await _app.DisposeAsync();
        }
        _key.Dispose();
    }
}
