using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Handlers;
using Jagveer.Platform.Runtime.Settings;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class SettingsTests
{
    /// <summary>What Accounts keeps for Ada and this app.</summary>
    private readonly JsonObject _kept = new() { ["theme"] = "dark" };

    private async Task<TestApp> StartAsync()
    {
        var app = await TestApp.StartAsync(services => services.AddHandlers(typeof(SettingsTests).Assembly), endpoints => endpoints.MapSettings());
        app.AccountsApi = request =>
        {
            if (request.Line == "GET v1/accounts/ada/settings?product=stories")
                return FakeHttp.Reply(HttpStatusCode.OK, new JsonObject { ["settings"] = _kept.DeepClone() }.ToJsonString());
            if (!request.Line.StartsWith("PUT v1/accounts/ada/settings/", StringComparison.Ordinal)) return FakeHttp.Reply(HttpStatusCode.NotFound);
            var body = JsonNode.Parse(request.Body)!;
            Assert.Equal("stories", (string?)body["product"]);
            _kept[request.Line.Split('/')[^1]] = body["value"]!.DeepClone();
            return new HttpResponseMessage(HttpStatusCode.NoContent);
        };
        return app;
    }

    [Fact]
    public async Task APersonReadsWhatTheyDecidedAndChangesIt()
    {
        await using var app = await StartAsync();
        var token = TestApp.Token();
        var changed = await app.SendAsync("PUT /api/settings/explore.hiddenKinds", token, JsonContent.Create(new { value = new[] { "poem" } }));
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        var all = await (await app.SendAsync("GET /api/settings", token)).Content.ReadAsStringAsync();
        Assert.Equal("""{"theme":"dark","explore.hiddenKinds":["poem"]}""", all);
    }

    [Theory]
    [InlineData("theme", "\"pink\"")]
    [InlineData("Theme", "\"dark\"")]
    [InlineData("explore..kinds", "1")]
    [InlineData("explore", "null")]
    public async Task WhatCantBeKeptIsRefusedHere(string key, string value)
    {
        await using var app = await StartAsync();
        var body = new StringContent($$"""{"value":{{value}}}""", null, "application/json");
        Assert.Equal((400, "invalid-request"), await (await app.SendAsync("PUT /api/settings/" + key, TestApp.Token(), body)).CodeAsync());
        Assert.DoesNotContain(app.Accounts.Requests, request => request.Line.StartsWith("PUT", StringComparison.Ordinal));
    }

    [Fact]
    public async Task OnlyThePersonSignedInHasThem()
    {
        await using var app = await StartAsync();
        Assert.Equal(401, (int)(await app.SendAsync("GET /api/settings")).StatusCode);
        Assert.Equal(403, (int)(await app.SendAsync("GET /api/settings", TestApp.Key)).StatusCode);
        app.Away = true;
        Assert.Equal(503, (int)(await app.SendAsync("GET /api/settings", TestApp.Token())).StatusCode);
    }

    [Theory]
    [InlineData("language", "\"\"", true)]
    [InlineData("language", "\"de\"", true)]
    [InlineData("language", "\"zh-Hant-TW\"", true)]
    [InlineData("language", "\"d\"", false)]
    [InlineData("language", "\"<b>\"", false)]
    [InlineData("language", "7", false)]
    [InlineData("singleKeys", "false", true)]
    [InlineData("singleKeys", "\"no\"", false)]
    [InlineData("stories.speed", "1.5", true)]
    public void AccountsKnowsWhatIsTheSameInEveryApp(string key, string value, bool good) =>
        Assert.Equal(good, PersonSettings.FindError(key, JsonSerializer.Deserialize<JsonElement>(value)) is null);

    [Fact]
    public void ASettingIsShort()
    {
        static string? Error(string key, int length) => PersonSettings.FindError(key, JsonSerializer.SerializeToElement(new string('a', length)));
        Assert.Null(Error(new string('a', 64), 1998));
        Assert.NotNull(Error("a", 1999));
        Assert.NotNull(Error(new string('a', 65), 1));
        Assert.True(PersonSettings.IsShared("theme"));
        Assert.False(PersonSettings.IsShared("aiModel"));
    }
}
