using System.Net;
using System.Text.Json;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ConfigEndpointTests
{
    private static async Task<JsonElement> ReadAsync(Dictionary<string, string?>? settings = null, Func<IServiceProvider, object>? own = null)
    {
        await using var app = await TestApp.StartAsync(settings: settings, endpoints: host =>
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", ["connectors"]), own));
        using var response = await app.SendAsync("GET /api/config");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var text = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("fixture", text, StringComparison.Ordinal); // Accounts:ClientSecret
        return JsonSerializer.Deserialize<JsonElement>(text);
    }

    [Fact]
    public async Task AnyoneCanReadWhatTheWebAppNeeds()
    {
        var config = await ReadAsync();
        Assert.Equal("Stories", config.GetProperty("app").GetProperty("name").GetString());
        Assert.Matches(@"\A[0-9]+\.[0-9]+\.[0-9]+[a-z0-9.-]*\z", config.GetProperty("app").GetProperty("version").GetString());
        Assert.Equal($$"""{"authority":"{{TestApp.Issuer}}","clientId":"stories"}""", config.GetProperty("signIn").GetRawText());
        Assert.Equal("https://account.example.org/members?product=stories", config.GetProperty("account").GetProperty("manageWorkspace").GetString());
        var customization = config.GetProperty("customization");
        Assert.Equal(1, customization.GetProperty("version").GetInt32());
        Assert.Equal("stories", customization.GetProperty("instance").GetProperty("productId").GetString());
        Assert.True(customization.GetProperty("features").GetProperty("connectors").GetBoolean());
        Assert.Equal("{}", config.GetProperty("settings").GetRawText());
        Assert.False(config.GetProperty("bugReports").GetBoolean());
        Assert.False(config.GetProperty("textOnlyBugReports").GetBoolean());
        Assert.False(config.GetProperty("supportAnswersBugReports").GetBoolean());
        Assert.Equal(8, config.EnumerateObject().Count());
    }

    [Fact]
    public async Task AnInstanceHasItsOwnNameClientAndSettings()
    {
        var config = await ReadAsync(
            new() { ["Instance:Id"] = "tales-east", ["Instance:Name"] = "Tales", ["Features:connectors"] = "false" },
            _ => new { UploadLimit = 5 });
        Assert.Equal("Tales", config.GetProperty("app").GetProperty("name").GetString());
        Assert.Equal("tales-east", config.GetProperty("signIn").GetProperty("clientId").GetString());
        Assert.Equal("https://account.example.org/billing?product=tales-east", config.GetProperty("account").GetProperty("upgrade").GetString());
        Assert.False(config.GetProperty("customization").GetProperty("features").GetProperty("connectors").GetBoolean());
        Assert.Equal("""{"uploadLimit":5}""", config.GetProperty("settings").GetRawText());
    }

    [Fact]
    public async Task ALinkCanLeadToTheSourceOfTheRunningVersion()
    {
        var config = await ReadAsync(new() { ["Links:Source"] = "https://code.example/stories/tree/{ref}", ["Links:Home"] = "/" });
        var running = ConfigEndpoint.GitRef(config.GetProperty("app").GetProperty("version").GetString()!);
        Assert.Equal($$"""{"home":"/","source":"https://code.example/stories/tree/{{running}}"}""",
            config.GetProperty("customization").GetProperty("links").GetRawText());
        config = await ReadAsync(new() { ["Links:Source"] = "none" });
        Assert.Equal("{}", config.GetProperty("customization").GetProperty("links").GetRawText());
    }

    [Theory]
    [InlineData("1.4.0", "v1.4.0")]
    [InlineData("1.4.0-rc.1", "v1.4.0-rc.1")]
    [InlineData("0.0.0-main.sha-62e34fd", "62e34fd")]
    [InlineData("0.0.0-dev", "main")]
    public void AVersionIsATagACommitOrMain(string version, string expected) => Assert.Equal(expected, ConfigEndpoint.GitRef(version));

    [Fact]
    public async Task ABrowserCanInstallTheAppUnderTheNameOfTheInstance()
    {
        await using var app = await TestApp.StartAsync(settings: new() { ["Instance:Name"] = "Tales" }, endpoints: host =>
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", [])));
        using var response = await app.SendAsync("GET /api/manifest.webmanifest");
        Assert.Equal("application/manifest+json", response.Content.Headers.ContentType?.MediaType);
        var manifest = JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync());
        Assert.Equal(("Tales", "/", "standalone"), (manifest.GetProperty("name").GetString(), manifest.GetProperty("start_url").GetString(), manifest.GetProperty("display").GetString()));
        // Chrome asks for the first two sizes, and Android cuts the last one into its own shape.
        Assert.Equal(["/icon-192.png 192x192 ", "/icon-512.png 512x512 ", "/icon-maskable.png 512x512 maskable"], Icons(manifest));
        Assert.False(manifest.TryGetProperty("share_target", out _));
    }

    [Fact]
    public async Task AnInstanceWithItsOwnIconIsInstalledUnderIt()
    {
        await using var app = await TestApp.StartAsync(settings: new() { ["Branding:Favicon"] = "/brand/icon.png" }, endpoints: host =>
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", [])));
        using var response = await app.SendAsync("GET /api/manifest.webmanifest");
        Assert.Equal(["/brand/icon.png any "], Icons(JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync())));
    }

    private static string[] Icons(JsonElement manifest) => [.. manifest.GetProperty("icons").EnumerateArray().Select(icon =>
        $"{icon.GetProperty("src")} {icon.GetProperty("sizes")} {(icon.TryGetProperty("purpose", out var purpose) ? purpose : "")}")];

    [Fact]
    public async Task OtherAppsCanShareToThePageThatTakesIt()
    {
        await using var app = await TestApp.StartAsync(endpoints: host =>
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", []), shareTo: "/capture"));
        using var response = await app.SendAsync("GET /api/manifest.webmanifest");
        var manifest = JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync());
        Assert.Equal("""{"action":"/capture","method":"GET","params":{"title":"title","text":"text","url":"url"}}""",
            manifest.GetProperty("share_target").GetRawText());
    }
}
