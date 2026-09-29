using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Qord.Sfu;
using Xunit;

namespace Qord.Sfu.Tests;

// Federation HTTP surface (federation-client_20260928 phase 1): the
// /.well-known/qord.json manifest is always mapped; /join/<token> serves the
// static deep-link page (no auth, token embedded); token-bearing API
// endpoints carry wildcard CORS (+ preflight) so any qord deployment's page
// can call them — the bearer-token model has nothing ambient to leak.
// Static shells and /ws stay untouched.
public class FederationHttpTests : IAsyncDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"qord-fedhttp-{Guid.NewGuid():N}.db");
    private readonly SfuHost _host;
    private readonly HttpClient _http = new();

    public FederationHttpTests()
    {
        _host = new SfuHost(dbPath: _dbPath, federation: new FederationOptions
        {
            Name = "test hub",
            Description = "a hub for tests",
            Icon = "https://hub.test/icon.png",
        });
    }

    [Fact]
    public async Task ManifestIsAlwaysMappedWithConfiguredShape()
    {
        await _host.StartAsync();

        var manifest = await _http.GetFromJsonAsync<JsonElement>($"{_host.Url}/.well-known/qord.json");
        Assert.Equal("qord", manifest.GetProperty("server").GetString());
        Assert.Equal("test hub", manifest.GetProperty("name").GetString());
        Assert.Equal("a hub for tests", manifest.GetProperty("description").GetString());
        Assert.Equal("https://hub.test/icon.png", manifest.GetProperty("icon").GetString());

        // A deployment without Server:Name config still advertises the
        // manifest — bare name, no description/icon keys.
        await using var plain = new SfuHost();
        await plain.StartAsync();
        var bare = await _http.GetFromJsonAsync<JsonElement>($"{plain.Url}/.well-known/qord.json");
        Assert.Equal("qord", bare.GetProperty("server").GetString());
        Assert.Equal("qord", bare.GetProperty("name").GetString());
        Assert.False(bare.TryGetProperty("description", out _));
        Assert.False(bare.TryGetProperty("icon", out _));
        await plain.DisposeAsync();
    }

    [Fact]
    public async Task JoinPageServesEmbeddedTokenWithoutAuth()
    {
        await _host.StartAsync();

        var response = await _http.GetAsync($"{_host.Url}/join/inv_join123");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
        var page = await response.Content.ReadAsStringAsync();
        Assert.Contains("inv_join123", page);
        Assert.Contains("test hub", page);

        // The page is a static handoff — any token shape renders; validation
        // happens later on CLAIM/AUTH, never here.
        var legacy = await _http.GetAsync($"{_host.Url}/join/tok_legacy");
        Assert.Equal(HttpStatusCode.OK, legacy.StatusCode);
    }

    [Fact]
    public async Task WildcardCorsCoversTokenBearerApis()
    {
        await _host.StartAsync();

        foreach (var path in new[]
                 {
                     "/.well-known/qord.json", "/auth/methods", "/recordings/1",
                     "/clips/someshare/meta", "/edits?room=general", "/bots",
                 })
        {
            var request = new HttpRequestMessage(HttpMethod.Get, $"{_host.Url}{path}");
            request.Headers.TryAddWithoutValidation("Origin", "https://elsewhere.example");
            var response = await _http.SendAsync(request);
            Assert.True(response.Headers.Contains("Access-Control-Allow-Origin"), path);
            Assert.Equal("*", response.Headers.GetValues("Access-Control-Allow-Origin").Single());
        }

        // Preflight (POST /edits carries a JSON content type) is answered by
        // the middleware itself: 204 + wildcard + requested headers allowed.
        var preflight = new HttpRequestMessage(HttpMethod.Options, $"{_host.Url}/edits");
        preflight.Headers.TryAddWithoutValidation("Origin", "https://elsewhere.example");
        preflight.Headers.TryAddWithoutValidation("Access-Control-Request-Method", "POST");
        preflight.Headers.TryAddWithoutValidation("Access-Control-Request-Headers", "content-type");
        var options = await _http.SendAsync(preflight);
        Assert.Equal(HttpStatusCode.NoContent, options.StatusCode);
        Assert.Equal("*", options.Headers.GetValues("Access-Control-Allow-Origin").Single());
        Assert.Contains("POST", options.Headers.GetValues("Access-Control-Allow-Methods").Single());
        Assert.Contains("content-type", options.Headers.GetValues("Access-Control-Allow-Headers").Single());

        // Range-bearing GETs (the replay decoder) preflight too.
        var rangePreflight = new HttpRequestMessage(HttpMethod.Options, $"{_host.Url}/recordings/1");
        rangePreflight.Headers.TryAddWithoutValidation("Origin", "https://elsewhere.example");
        rangePreflight.Headers.TryAddWithoutValidation("Access-Control-Request-Method", "GET");
        rangePreflight.Headers.TryAddWithoutValidation("Access-Control-Request-Headers", "range");
        var rangeOptions = await _http.SendAsync(rangePreflight);
        Assert.Equal(HttpStatusCode.NoContent, rangeOptions.StatusCode);
        Assert.Contains("range", rangeOptions.Headers.GetValues("Access-Control-Allow-Headers").Single());
    }

    [Fact]
    public async Task StaticAndOtherPathsStayCorsFree()
    {
        await _host.StartAsync();

        foreach (var path in new[] { "/", "/c/someshare", "/edit/3", "/ws" })
        {
            var request = new HttpRequestMessage(HttpMethod.Get, $"{_host.Url}{path}");
            request.Headers.TryAddWithoutValidation("Origin", "https://elsewhere.example");
            var response = await _http.SendAsync(request);
            Assert.False(response.Headers.Contains("Access-Control-Allow-Origin"), path);
        }

        // Preflight outside the token-bearing scope is not intercepted.
        var preflight = new HttpRequestMessage(HttpMethod.Options, $"{_host.Url}/c/someshare");
        preflight.Headers.TryAddWithoutValidation("Origin", "https://elsewhere.example");
        preflight.Headers.TryAddWithoutValidation("Access-Control-Request-Method", "GET");
        var options = await _http.SendAsync(preflight);
        Assert.NotEqual(HttpStatusCode.NoContent, options.StatusCode);
        Assert.False(options.Headers.Contains("Access-Control-Allow-Origin"));
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        await _host.DisposeAsync();
        try
        {
            File.Delete(_dbPath);
        }
        catch (IOException)
        {
        }
    }
}
