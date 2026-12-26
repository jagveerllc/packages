using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Handlers;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>"Report a bug": whether the web app offers it, and what Accounts gets.</summary>
public sealed class BugReportTests
{
    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0];

    private static async Task<TestApp> StartAsync(HttpStatusCode status = HttpStatusCode.Accepted, string answer = "{}")
    {
        var app = await TestApp.StartAsync(services => services.AddHandlers(typeof(BugReportTests).Assembly), host =>
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", [])));
        app.AccountsApi = request => request.Line == "GET v1/bug-reports"
            ? FakeHttp.Reply(HttpStatusCode.OK, """{"open":true}""")
            : FakeHttp.Reply(status, answer);
        return app;
    }

    private static async Task<bool> OfferedAsync(TestApp app) =>
        (await (await app.SendAsync("GET /api/config")).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("bugReports").GetBoolean();

    private static Task<HttpResponseMessage> SendAsync(TestApp app, string? token, string? text = "The list is empty.", string? path = "/w/lab", byte[]? screenshot = null) =>
        app.SendAsync("POST /api/bug-reports", token, JsonContent.Create(new { text, path, window = "1280 × 800", language = "de", screenshot, log = "12:00 error" }));

    private static JsonNode? Sent(TestApp app) =>
        app.Accounts.Requests.SingleOrDefault(request => request.Line == "POST v1/bug-reports") is { } sent ? JsonNode.Parse(sent.Body) : null;

    [Fact]
    public async Task TheWebAppOffersItWhenAccountsHasAnAddress()
    {
        await using var app = await StartAsync();
        Assert.True(await OfferedAsync(app));
        // Not on every page.
        Assert.True(await OfferedAsync(app));
        Assert.Single(app.Accounts.Requests, request => request.Line == "GET v1/bug-reports");
    }

    [Theory]
    [InlineData(200, """{"open":false}""")]
    [InlineData(404, "")]
    [InlineData(500, "{}")]
    public async Task ItStartsWithoutTheButtonOtherwise(int status, string answer)
    {
        await using var app = await StartAsync();
        app.AccountsApi = _ => FakeHttp.Reply((HttpStatusCode)status, answer);
        Assert.False(await OfferedAsync(app));
    }

    [Fact]
    public async Task AccountsGetsTheReportWithWhatTheServerKnows()
    {
        await using var app = await StartAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(app, TestApp.Token(), "  The list is empty. ", screenshot: Jpeg)).StatusCode);
        var report = Sent(app)!;
        Assert.Equal(("ada", "The list is empty.", "/w/lab"), ((string?)report["reporter"], (string?)report["text"], (string?)report["path"]));
        Assert.Matches(@"\A[0-9]+\.[0-9]+\.[0-9]+", (string?)report["version"]);
        Assert.Equal(("1280 × 800", "de", "/9j/4A==", "12:00 error"),
            ((string?)report["window"], (string?)report["language"], (string?)report["screenshot"], (string?)report["log"]));
    }

    [Fact]
    public async Task OnlyPeopleSendOne()
    {
        await using var app = await StartAsync();
        Assert.Equal((401, "unauthorized"), await (await SendAsync(app, null)).CodeAsync());
        Assert.Equal((403, "insufficient-scope"), await (await SendAsync(app, TestApp.Key)).CodeAsync());
        Assert.Null(Sent(app));
    }

    [Fact]
    public async Task ItSaysWhatIsMissing()
    {
        await using var app = await StartAsync();
        var problem = await (await SendAsync(app, TestApp.Token(), "  ")).ProblemAsync();
        Assert.Equal((400, "Say what went wrong."), (problem.GetProperty("status").GetInt32(), problem.GetProperty("detail").GetString()));
        Assert.Null(Sent(app));
    }

    [Theory]
    [InlineData(429, """{"code":"too-many-reports","detail":"You can send 20 reports a day."}""", "too-many-reports", "You can send 20 reports a day.")]
    [InlineData(500, "{}", "accounts-unavailable", "Your report can't be sent right now. Try again in a minute.")]
    public async Task ThePersonReadsWhyItWasntSent(int status, string answer, string code, string sentence)
    {
        await using var app = await StartAsync((HttpStatusCode)status, answer);
        var response = await SendAsync(app, TestApp.Token());
        Assert.Equal(code, (await response.CodeAsync()).Code);
        Assert.Equal(sentence, (await response.ProblemAsync()).GetProperty("detail").GetString());
    }

    [Fact]
    public void AReportHasLimits()
    {
        var good = new BugReport("ada", new string('a', 4000), "/w/lab", "1.0.0")
        {
            Browser = "Firefox", Screenshot = [.. Jpeg, .. new byte[500 * 1024 - 4]], Log = new string('a', BugReport.MaxLog)
        };
        Assert.Null(good.FindError());
        var escaped = new string('本', 1000);
        var largest = good with
        {
            Text = new string('本', BugReport.MaxText), Log = new string('本', BugReport.MaxLog),
            Path = "/" + escaped[1..], Version = escaped, Browser = escaped, Language = escaped, Window = escaped
        };
        Assert.Null(largest.FindError());
        Assert.True(JsonSerializer.SerializeToUtf8Bytes(largest).Length < 1_000_000);
        Assert.Null((good with { Screenshot = null, Log = null }).FindError());
        Assert.All(
        [
            good with { Text = good.Text + "a" }, good with { Path = "https://elsewhere.example" }, good with { Path = "/a\nb" },
            good with { Path = "//other.example" }, good with { Path = "/\\other.example" }, good with { Path = "/a b" },
            good with { Path = "/a?key=1" }, good with { Path = "/a#fragment" },
            good with { Browser = "a\r\nBcc: b" }, good with { Screenshot = [.. good.Screenshot!, 0] }, good with { Screenshot = [1, 2, 3] },
            good with { Log = good.Log + "a" }
        ], report => Assert.NotNull(report.FindError()));
    }
}
