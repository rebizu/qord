using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Data.Sqlite;
using Qord.Sfu.Protocol;
using Qord.Sfu.Storage;

namespace Qord.Sfu.Auth;

/// <summary>Raised for OIDC handshake failures and mapped to an HTTP status
/// by the endpoints — a broken handshake is an error response, never a crash.</summary>
public sealed class OidcHandshakeException : Exception
{
    public int StatusCode { get; }

    public OidcHandshakeException(int statusCode, string reason) : base(reason)
    {
        StatusCode = statusCode;
    }
}

/// <summary>Generic OIDC relying party (oidc-signup_20260922): builds the
/// authorize redirect, exchanges the code, validates the RS256 id_token
/// (signature, issuer, audience, expiry, nonce) and resolves the account —
/// known identity → sign in; verified email match → link; otherwise a new
/// member account. Discovery is fetched once per instance; the JWKS is
/// fetched per callback so provider key rotation is picked up immediately.
/// Pending handshakes (state → nonce) live in memory: a restart invalidates
/// in-flight logins, acceptable for a login path.</summary>
public sealed class OidcService
{
    public const string Provider = "oidc";
    public const string Scope = "openid email profile";

    private static readonly TimeSpan PendingTtl = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan ClockSkew = TimeSpan.FromMinutes(1);
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    private sealed record OidcDiscovery(string AuthorizationEndpoint, string TokenEndpoint, string JwksUri);

    private sealed record PendingLogin(string Nonce, long CreatedMs, string? Opener);

    /// <summary>The outcome of a completed handshake: the session plus the
    /// popup-mode opener (null for the classic same-origin flow).</summary>
    public sealed record OidcCallbackResult(string Session, string? Opener);

    private readonly OidcOptions _options;
    private readonly IdentityStores _identity;
    private readonly ConcurrentDictionary<string, PendingLogin> _pending = new();
    private OidcDiscovery? _discovery;

    public OidcService(OidcOptions options, IdentityStores identity)
    {
        _options = options;
        _identity = identity;
    }

    /// <summary>Builds the provider authorize redirect for a fresh pending
    /// handshake. <paramref name="redirectUri"/> is the caller's public
    /// callback URL (derived from the request host). <paramref name="opener"/>
    /// binds a popup-mode login to the foreign qord page that opened it
    /// (federation-client_20260928) — a strict http(s) origin or 400, so the
    /// callback can echo it back as a postMessage target without it ever
    /// being attacker-chosen free text.</summary>
    public async Task<string> BuildAuthorizeUrlAsync(string redirectUri, string? opener = null)
    {
        var normalizedOpener = NormalizeOpener(opener);
        var discovery = await GetDiscoveryAsync();
        SweepExpiredPending();
        var state = $"st_{Guid.NewGuid():N}";
        var nonce = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        _pending[state] = new PendingLogin(nonce, NowMs(), normalizedOpener);
        return QueryHelpers.AddQueryString(discovery.AuthorizationEndpoint, new Dictionary<string, string?>
        {
            ["client_id"] = _options.ClientId,
            ["response_type"] = "code",
            ["scope"] = Scope,
            ["redirect_uri"] = redirectUri,
            ["state"] = state,
            ["nonce"] = nonce,
        });
    }

    /// <summary>A bare http(s) origin or null; anything else (non-http
    /// scheme, path, query, fragment) is a 400 — the opener becomes a
    /// postMessage targetOrigin, never free-form text.</summary>
    private static string? NormalizeOpener(string? opener)
    {
        if (string.IsNullOrEmpty(opener))
            return null;
        if (!Uri.TryCreate(opener, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("http" or "https")
            || uri.PathAndQuery != "/"
            || uri.Fragment.Length > 0)
            throw new OidcHandshakeException(400, "invalid opener origin");
        return uri.GetLeftPart(UriPartial.Authority);
    }

    /// <summary>Completes the round-trip: validates state, exchanges the code,
    /// validates the id_token and resolves the account. Returns the raw
    /// session token (same store as invite claims) plus the bound popup
    /// opener, if this handshake started as a foreign popup login.</summary>
    public async Task<OidcCallbackResult> HandleCallbackAsync(string? code, string? state, string redirectUri)
    {
        if (string.IsNullOrEmpty(code) || string.IsNullOrEmpty(state))
            throw new OidcHandshakeException(400, "missing code or state");
        if (!_pending.TryRemove(state, out var pending))
            throw new OidcHandshakeException(400, "unknown state");
        if (NowMs() - pending.CreatedMs > PendingTtl.TotalMilliseconds)
            throw new OidcHandshakeException(400, "login expired, retry");

        var discovery = await GetDiscoveryAsync();
        var idToken = await ExchangeCodeAsync(code, redirectUri, discovery.TokenEndpoint);
        var claims = await ValidateIdTokenAsync(idToken, pending.Nonce, discovery.JwksUri);
        return new OidcCallbackResult(ResolveAccount(claims), pending.Opener);
    }

    /// <summary>Logins abandoned before their callback would otherwise sit in
    /// the map forever; swept on each new login. Concurrent sweeps race
    /// benignly on TryRemove.</summary>
    private void SweepExpiredPending()
    {
        var cutoff = NowMs() - PendingTtl.TotalMilliseconds;
        foreach (var (state, pending) in _pending)
        {
            if (pending.CreatedMs < cutoff)
                _pending.TryRemove(state, out _);
        }
    }

    private async Task<string> ExchangeCodeAsync(string code, string redirectUri, string tokenEndpoint)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code,
            ["redirect_uri"] = redirectUri,
            ["client_id"] = _options.ClientId,
            ["client_secret"] = _options.ClientSecret,
        });
        HttpResponseMessage response;
        try
        {
            response = await Http.PostAsync(tokenEndpoint, content);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new OidcHandshakeException(502, "token endpoint unreachable");
        }
        using (response)
        {
            if (!response.IsSuccessStatusCode)
                throw new OidcHandshakeException(400, "code exchange rejected by provider");
            using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            if (!body.RootElement.TryGetProperty("id_token", out var idToken)
                || idToken.GetString() is not { Length: > 0 } token)
                throw new OidcHandshakeException(400, "provider returned no id_token");
            return token;
        }
    }

    private async Task<OidcClaims> ValidateIdTokenAsync(string token, string expectedNonce, string jwksUri)
    {
        var parts = token.Split('.');
        if (parts.Length != 3)
            throw new OidcHandshakeException(400, "malformed id_token");

        JsonElement header;
        JsonElement payload;
        byte[] signature;
        try
        {
            header = ParseB64Json(parts[0]);
            payload = ParseB64Json(parts[1]);
            signature = B64UrlDecode(parts[2]);
        }
        catch (Exception e) when (e is FormatException or JsonException)
        {
            throw new OidcHandshakeException(400, "malformed id_token");
        }

        if (ReqString(header, "alg") != "RS256")
            throw new OidcHandshakeException(400, "unsupported id_token algorithm");
        var kid = header.TryGetProperty("kid", out var k) && k.ValueKind == JsonValueKind.String
            ? k.GetString()
            : null;

        using var rsa = await GetSigningKeyAsync(jwksUri, kid);
        var signingInput = Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}");
        if (!rsa.VerifyData(signingInput, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new OidcHandshakeException(400, "id_token signature invalid");

        if (!string.Equals(ReqString(payload, "iss").TrimEnd('/'), _options.Issuer.TrimEnd('/'),
                StringComparison.Ordinal))
            throw new OidcHandshakeException(400, "id_token issuer mismatch");
        if (!AudienceMatches(payload))
            throw new OidcHandshakeException(400, "id_token audience mismatch");
        if (ReqInt64(payload, "exp") < DateTimeOffset.UtcNow.ToUnixTimeSeconds() - ClockSkew.TotalSeconds)
            throw new OidcHandshakeException(400, "id_token expired");

        var sub = ReqString(payload, "sub");
        if (sub.Length == 0)
            throw new OidcHandshakeException(400, "id_token missing sub");
        // The nonce binds this id_token to the browser flow that started it.
        var nonce = ReqString(payload, "nonce");
        if (!string.Equals(nonce, expectedNonce, StringComparison.Ordinal))
            throw new OidcHandshakeException(400, "id_token nonce mismatch");

        return new OidcClaims(
            Sub: sub,
            Email: payload.TryGetProperty("email", out var email) && email.ValueKind == JsonValueKind.String
                ? email.GetString()
                : null,
            EmailVerified: BoolClaim(payload, "email_verified"),
            Name: payload.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String
                ? name.GetString()
                : null);
    }

    /// <summary>Known identity → its account; else a verified email matching
    /// an existing user → link; else a new member account. Unverified emails
    /// never link, never match and are never stored on the account.</summary>
    private string ResolveAccount(OidcClaims claims)
    {
        var known = _identity.Identities.Resolve(Provider, claims.Sub);
        long userId;
        if (known is not null)
        {
            userId = known.UserId;
        }
        else if (claims.EmailVerified && claims.Email is { Length: > 0 }
                 && _identity.Users.FindByEmail(claims.Email) is { } match)
        {
            try
            {
                _identity.Identities.Link(Provider, claims.Sub, claims.Email, match.Id);
            }
            catch (SqliteException)
            {
                // Resolve/link race: another login linked this uid first.
            }
            userId = match.Id;
        }
        else
        {
            var email = claims.EmailVerified ? claims.Email : null;
            var name = SanitizeName(claims.Name)
                ?? LocalPart(claims.Email) // only reached with a verified email
                ?? "user";
            var user = _identity.Users.Create(name, UserRoles.Member, email: email);
            try
            {
                _identity.Identities.Link(Provider, claims.Sub, claims.Email, user.Id);
            }
            catch (SqliteException)
            {
                // Resolve/link race: the uid is already linked; use that row.
                userId = _identity.Identities.Resolve(Provider, claims.Sub)!.UserId;
                return _identity.Sessions.Issue(userId);
            }
            userId = user.Id;
        }
        return _identity.Sessions.Issue(userId);
    }

    /// <summary>Trims and caps display names to the CLAIM limit; null when
    /// nothing usable remains (caller falls back to the email local part).</summary>
    private static string? SanitizeName(string? name)
    {
        if (string.IsNullOrWhiteSpace(name))
            return null;
        var trimmed = name.Trim();
        return trimmed.Length == 0 ? null
            : trimmed.Length > SfuClaim.MaxNameLength ? trimmed[..SfuClaim.MaxNameLength]
            : trimmed;
    }

    private static string? LocalPart(string? email)
    {
        if (string.IsNullOrEmpty(email))
            return null;
        var at = email.IndexOf('@');
        return at > 0 ? email[..at] : null;
    }

    private async Task<OidcDiscovery> GetDiscoveryAsync()
    {
        if (_discovery is { } cached)
            return cached;
        using var body = await FetchJsonAsync($"{_options.Issuer.TrimEnd('/')}/.well-known/openid-configuration",
            "OIDC discovery document");
        var root = body.RootElement;
        _discovery = new OidcDiscovery(
            AuthorizationEndpoint: ReqString(root, "authorization_endpoint"),
            TokenEndpoint: ReqString(root, "token_endpoint"),
            JwksUri: ReqString(root, "jwks_uri"));
        return _discovery;
    }

    /// <summary>Fetches the provider JWKS fresh on every callback and returns
    /// the matching RSA key (single key used when no kid is present).</summary>
    private async Task<RSA> GetSigningKeyAsync(string jwksUri, string? kid)
    {
        using var body = await FetchJsonAsync(jwksUri, "provider JWKS");
        foreach (var key in body.RootElement.GetProperty("keys").EnumerateArray())
        {
            if (ReqString(key, "kty") != "RSA")
                continue;
            if (kid is not null && key.TryGetProperty("kid", out var k) && ReqString(key, "kid") != kid)
                continue;
            var rsa = RSA.Create();
            try
            {
                rsa.ImportParameters(new RSAParameters
                {
                    Modulus = B64UrlDecode(ReqString(key, "n")),
                    Exponent = B64UrlDecode(ReqString(key, "e")),
                });
            }
            catch (Exception e) when (e is CryptographicException or FormatException)
            {
                rsa.Dispose();
                throw new OidcHandshakeException(502, "provider returned an unusable signing key");
            }
            return rsa;
        }
        throw new OidcHandshakeException(400, "no matching provider signing key");
    }

    private static async Task<JsonDocument> FetchJsonAsync(string url, string what)
    {
        string body;
        try
        {
            body = await Http.GetStringAsync(url);
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            throw new OidcHandshakeException(502, $"{what} unreachable");
        }
        try
        {
            return JsonDocument.Parse(body);
        }
        catch (JsonException)
        {
            throw new OidcHandshakeException(502, $"provider returned an invalid {what}");
        }
    }

    private bool AudienceMatches(JsonElement payload)
    {
        if (!payload.TryGetProperty("aud", out var aud))
            throw new OidcHandshakeException(400, "id_token missing aud");
        if (aud.ValueKind == JsonValueKind.Array)
            return aud.EnumerateArray().Any(a => a.GetString() == _options.ClientId);
        return aud.GetString() == _options.ClientId;
    }

    private static string ReqString(JsonElement element, string property)
    {
        if (element.ValueKind == JsonValueKind.Object && element.TryGetProperty(property, out var value)
            && value.ValueKind == JsonValueKind.String)
            return value.GetString()!;
        throw new OidcHandshakeException(400, $"id_token/discovery missing {property}");
    }

    private static long ReqInt64(JsonElement element, string property)
    {
        if (element.ValueKind == JsonValueKind.Object && element.TryGetProperty(property, out var value)
            && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number))
            return number;
        throw new OidcHandshakeException(400, $"id_token missing {property}");
    }

    private static bool BoolClaim(JsonElement payload, string property)
    {
        if (!payload.TryGetProperty(property, out var value))
            return false;
        return value.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.String => value.GetString() == "true",
            _ => false,
        };
    }

    private static JsonElement ParseB64Json(string segment) =>
        JsonDocument.Parse(Encoding.UTF8.GetString(B64UrlDecode(segment))).RootElement;

    private static byte[] B64UrlDecode(string value)
    {
        var base64 = value.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(base64.PadRight(base64.Length + (4 - base64.Length % 4) % 4, '='));
    }

    private static long NowMs() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}

/// <summary>The verified identity claims qord acts on, extracted from a
/// validated id_token.</summary>
public sealed record OidcClaims(string Sub, string? Email, bool EmailVerified, string? Name);
