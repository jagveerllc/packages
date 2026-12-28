using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Runtime.Measurement;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class MeasurementTests
{
    private const string Website = "https://example.org";
    private const string Stream = "G-ABC1234567";
    private const string Secret = "a_secret-of-the-stream";
    private const string Consent = "/api/measurement/consent";

    private readonly long _now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    private readonly FakeHttp _google = new(HttpStatusCode.NoContent);

    private string Choice => $"v1.yes.{_now + 900}";
    private string Context => $"v1.{Stream}.1234.5678.999.{_now + 1700}";
    private string Cookies => $"theme=dark; __Host-jv-consent={Choice}; __Host-jv-ga={Context}";
    private string Mark => $"v1.{Stream}.{_now + 900}";

    private static Dictionary<string, string?> On(string? key = null, string? value = null)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Analytics:Enabled"] = "true", ["Analytics:Website"] = Website, ["Analytics:MeasurementId"] = Stream, ["Analytics:ApiSecret"] = Secret
        };
        if (key is not null) settings[key] = value;
        return settings;
    }

    private Task<TestApp> StartAsync(Dictionary<string, string?>? settings = null) => TestApp.StartAsync(
        services => services.AddHttpClient(MeasurementSetup.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => _google),
        app =>
        {
            app.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(app.Configuration, "stories", []));
            app.MapBrowserActions("story_opened", "music_played");
            app.MapPost("/api/publish/{status:int}", (int status) => Results.Json(new Published(status == 201), statusCode: status))
                .MeasureOnSuccess("story_published", (answer, _) => answer is Published { Public: true }).RequireAuthorization().AllowKeys("read");
        }, settings ?? On());

    private sealed record Published(bool Public);

    private static async Task<HttpResponseMessage> SendAsync(TestApp app, HttpMethod method, string url, string? body = null, string? token = null,
        params (string Name, string? Value)[] headers)
    {
        using var message = new HttpRequestMessage(method, url.StartsWith('/') ? TestApp.Url + url : url);
        if (body is not null) message.Content = new StringContent(body, Encoding.UTF8, "application/x-www-form-urlencoded");
        if (token is not null) message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        foreach (var (name, value) in headers)
        {
            message.Headers.Remove(name);
            if (value is not null) message.Headers.TryAddWithoutValidation(name, value);
        }
        using var client = app.Server.CreateClient();
        return await client.SendAsync(message);
    }

    /// <summary>As the website's page sends it. The last headers win.</summary>
    private static Task<HttpResponseMessage> ChooseAsync(TestApp app, string body, params (string Name, string? Value)[] headers) =>
        SendAsync(app, HttpMethod.Post, Consent, body, null,
            [("Origin", Website), ("Sec-Fetch-Site", "same-site"), ("Sec-Fetch-Mode", "cors"), .. headers]);

    /// <summary>As the app's page sends it.</summary>
    private Task<HttpResponseMessage> ActAsync(TestApp app, string url = "/api/measurement/story_opened", params (string Name, string? Value)[] headers) =>
        SendAsync(app, HttpMethod.Post, url, null, TestApp.Token(), [("Sec-Fetch-Site", "same-origin"), ("Cookie", Cookies), .. headers]);

    private static string[] CookiesOf(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var values) ? [.. values] : [];

    private async Task<IReadOnlyList<FakeHttp.Request>> SentAsync(int count)
    {
        for (var i = 0; i < 200 && _google.Requests.Count < count; i++) await Task.Delay(10);
        return _google.Requests;
    }

    [Fact]
    public async Task ItIsOffUnlessTheInstallationTurnsItOn()
    {
        await using var app = await StartAsync([]);
        using var consent = await ChooseAsync(app, $"consent={Choice}&context={Context}");
        Assert.Equal(HttpStatusCode.NotFound, consent.StatusCode);
        using var opened = await ActAsync(app);
        Assert.Equal(HttpStatusCode.NoContent, opened.StatusCode);
        Assert.Empty(CookiesOf(opened));
        using var config = await app.SendAsync("GET /api/config");
        Assert.DoesNotContain("privacy=analytics", await config.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Empty(_google.Requests);
    }

    [Fact]
    public async Task TheWebsitePassesOnAChoiceThatTheAppForgetsSoon()
    {
        await using var app = await StartAsync();
        using var response = await ChooseAsync(app, $"consent={Choice}&context={Context}");
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(Website, Assert.Single(response.Headers.GetValues("Access-Control-Allow-Origin")));
        Assert.Equal("true", Assert.Single(response.Headers.GetValues("Access-Control-Allow-Credentials")));
        Assert.True(response.Headers.CacheControl?.NoStore);
        var end = DateTimeOffset.FromUnixTimeSeconds(_now + 900).ToString("R");
        Assert.Equal(
            [$"__Host-jv-consent={Choice}; expires={end}; path=/; secure; samesite=lax", $"__Host-jv-ga={Context}; expires={end}; path=/; secure; samesite=lax"],
            CookiesOf(response));
    }

    [Theory]
    [InlineData("Origin", "https://game.example.org")]
    [InlineData("Origin", "https://example.org.elsewhere.test")]
    [InlineData("Origin", "http://example.org")]
    [InlineData("Origin", null)]
    [InlineData("Sec-Fetch-Site", "cross-site")]
    [InlineData("Sec-Fetch-Site", null)]
    [InlineData("Sec-Fetch-Mode", "navigate")]
    [InlineData("Host", "other.example.org")]
    public async Task NobodyElseCanChooseForAPerson(string header, string? value)
    {
        await using var app = await StartAsync();
        foreach (var body in new[] { $"consent={Choice}&context={Context}", "" })
        {
            using var response = await ChooseAsync(app, body, (header, value));
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            Assert.Empty(CookiesOf(response));
            Assert.False(response.Headers.Contains("Access-Control-Allow-Origin"));
        }
    }

    [Theory]
    [InlineData("Analytics:Enabled", "false")]
    [InlineData("Analytics:ApiSecret", "")]
    [InlineData("Analytics:ApiSecret", "not a secret of Google's")]
    public async Task AChoiceCanAlwaysBeTakenBack(string key, string value)
    {
        await using var app = await StartAsync(On(key, value));
        using var accepted = await ChooseAsync(app, $"consent={Choice}&context={Context}");
        Assert.Equal(HttpStatusCode.Forbidden, accepted.StatusCode);
        Assert.Empty(CookiesOf(accepted));
        using var opened = await ActAsync(app);
        Assert.Empty(CookiesOf(opened));

        using var response = await ChooseAsync(app, "", ("DNT", "1"), ("Sec-GPC", "1"));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        Assert.Equal(["__Host-jv-consent=", "__Host-jv-ga=", "__Host-jv-activation="], CookiesOf(response).Select(cookie => cookie.Split(';')[0]));
        Assert.All(CookiesOf(response), cookie => Assert.Contains("expires=Thu, 01 Jan 1970", cookie, StringComparison.Ordinal));
        Assert.Empty(_google.Requests);
        // Turned on without its secret, the log says why there is nothing.
        Assert.Equal(key == "Analytics:ApiSecret", app.Log.Entries.Any(entry => entry.Level == LogLevel.Warning && entry.Message.Contains("Analytics:ApiSecret", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task ABrokenChoiceIsRefused()
    {
        await using var app = await StartAsync();
        var good = $"consent={Choice}&context={Context}";
        foreach (var (body, status) in new[]
        {
            (good.Replace(".yes.", ".no.", StringComparison.Ordinal), 400), (good.Replace("ABC", "XYZ", StringComparison.Ordinal), 400),
            (good + "&more=1", 400), (good + "&consent=" + Choice, 400), ("context=" + Context, 400), (new string('x', 513), 413)
        })
        {
            using var response = await ChooseAsync(app, body);
            Assert.Equal(status, (int)response.StatusCode);
            Assert.Empty(CookiesOf(response));
        }
        using var refused = await ChooseAsync(app, good, ("Sec-GPC", "1"));
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
    }

    [Fact]
    public async Task AnActionGoesToGoogleWithoutAnythingAboutThePerson()
    {
        await using var app = await StartAsync();
        using var first = await ActAsync(app, "/api/publish/201?story=private");
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var end = DateTimeOffset.FromUnixTimeSeconds(_now + 900).ToString("R");
        Assert.Equal([$"__Host-jv-activation={Mark}; expires={end}; path=/; secure; samesite=lax; httponly"], CookiesOf(first));
        await SentAsync(1);
        using var second = await ActAsync(app, headers: ("Cookie", $"{Cookies}; __Host-jv-activation={Mark}"));
        Assert.Empty(CookiesOf(second));

        var sent = await SentAsync(2);
        Assert.All(sent, request => Assert.Equal($"POST mp/collect?measurement_id={Stream}&api_secret={Secret}", request.Line));
        Assert.All(sent, request => Assert.Null(request.Token));
        const string Event = """{"name":"NAME","params":{"session_id":999,"engagement_time_msec":1,"product":"stories"}}""";
        const string Start = """{"client_id":"1234.5678","consent":{"ad_user_data":"DENIED","ad_personalization":"DENIED"},"events":[""";
        Assert.Equal($"{Start}{Event.Replace("NAME", "story_published")},{Event.Replace("NAME", "activation")}]}}", sent[0].Body);
        Assert.Equal($"{Start}{Event.Replace("NAME", "story_opened")}]}}", sent[1].Body);
        Assert.DoesNotContain(app.Log.Entries, entry => entry.Message.Contains(Secret, StringComparison.Ordinal));
    }

    [Fact]
    public async Task OnlyWhatSucceedsForAPersonInTheAppIsCounted()
    {
        await using var app = await StartAsync();
        foreach (var (url, name, value) in new (string, string, string?)[]
        {
            ("/api/publish/409", "Accept", "*/*"), ("/api/publish/200", "Accept", "*/*"), // It isn't public.
            ("/api/publish/201", "Authorization", "Bearer " + TestApp.Key), ("/api/publish/201", "Authorization", null),
            ("/api/publish/201", "Sec-Fetch-Site", "cross-site"), ("/api/publish/201", "Sec-Fetch-Site", null),
            ("/api/publish/201", "DNT", "1"), ("/api/publish/201", "Sec-GPC", "1"), ("/api/publish/201", "Host", "other.example.org"),
            ("/api/publish/201", "Cookie", null), ("http://stories.example.org/api/publish/201", "Accept", "*/*")
        })
        {
            using var response = await ActAsync(app, url, (name, value));
            Assert.Empty(CookiesOf(response));
        }
        using var counted = await ActAsync(app);
        Assert.Single(await SentAsync(1));
        Assert.Contains("story_opened", _google.Requests[0].Body, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("__Host-jv-consent=CHOICE")]
    [InlineData("__Host-jv-ga=CONTEXT")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=CONTEXT; __Host-jv-consent=CHOICE")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=CONTEXT; __Host-jv-ga=CONTEXT")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=CONTEXT; __Host-jv-activation=a; __Host-jv-activation=b")]
    [InlineData("__Host-jv-consent=v1.no.1900; __Host-jv-ga=CONTEXT")]
    [InlineData("__Host-jv-consent=v1.yes.1000; __Host-jv-ga=CONTEXT")]
    [InlineData("__Host-jv-consent=v1.yes.15553001; __Host-jv-ga=CONTEXT")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-ABC1234567.1234.5678.999.2801")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-ABC1234567.1234.5678.999.1000")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-ABC1234567.1234.5678.0.2800")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-ABC1234567.1234.5678.9007199254740992.2800")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-ABC1234567.-1.5678.999.2800")]
    [InlineData("__Host-jv-consent=CHOICE; __Host-jv-ga=v1.G-OTHER00000.1234.5678.999.2800")]
    public void AnUnclearVisitIsNone(string cookies)
    {
        // At second 1000.
        string Cookies(string text) => text.Replace("CHOICE", "v1.yes.15553000", StringComparison.Ordinal)
            .Replace("CONTEXT", "v1.G-ABC1234567.1234.5678.999.2800", StringComparison.Ordinal);
        Assert.Null(Read(Cookies(cookies)));
        Assert.Equal(new Visit("1234.5678", 999, 2800, 15553000, true), Read(Cookies("__Host-jv-consent=CHOICE; __Host-jv-ga=CONTEXT")));

        static Visit? Read(string cookies)
        {
            var http = new DefaultHttpContext();
            http.Request.Headers.Cookie = cookies;
            return Visit.Read(http.Request, Stream, 1000);
        }
    }

    [Fact]
    public async Task TheMenuLeadsToTheChoice()
    {
        var settings = On();
        settings["Navigation:CustomLinks:0:Label"] = "Help";
        settings["Navigation:CustomLinks:0:Url"] = "https://help.example.org/";
        await using var app = await StartAsync(settings);
        using var response = await app.SendAsync("GET /api/config");
        var config = JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync());
        Assert.Equal("""[{"label":"Help","url":"https://help.example.org/"},{"label":"Analytics preferences","url":"https://example.org/?privacy=analytics"}]""",
            config.GetProperty("customization").GetProperty("navigation").GetProperty("customLinks").GetRawText());
    }

    [Theory]
    [InlineData("Analytics:Website", "")]
    [InlineData("Analytics:Website", "http://example.org")]
    [InlineData("Analytics:Website", "https://example.org/")]
    [InlineData("Analytics:Website", "https://elsewhere.test")]
    [InlineData("Analytics:Website", "https://stories.example.org")]
    [InlineData("Analytics:MeasurementId", "")]
    [InlineData("Analytics:MeasurementId", "UA-12345-1")]
    [InlineData("App:PublicUrl", "http://stories.example.org")]
    public async Task AWrongSettingStopsTheStart(string key, string value)
    {
        var failure = await Assert.ThrowsAsync<OptionsValidationException>(() => StartAsync(On(key, value)));
        Assert.Contains(key == "App:PublicUrl" || value.EndsWith(".test", StringComparison.Ordinal) || value.Contains("stories", StringComparison.Ordinal)
            ? "App:PublicUrl" : key, failure.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void AnActionHasAFixedName() => Assert.Throws<ArgumentException>(() =>
        WebApplication.CreateSlimBuilder().Build().MapPost("/", () => "").MeasureOnSuccess("Story published"));
}
