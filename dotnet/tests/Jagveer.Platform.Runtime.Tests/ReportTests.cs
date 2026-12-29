using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Handlers;
using Jagveer.Platform.Runtime.Reports;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>The whole way of a report: the app's route, its copy of the item, and what Accounts gets and answers.</summary>
public sealed class ReportTests
{
    private static readonly ReportedItem Post = new("post", "p1", "7", TestApp.Url + "/p/p1")
    {
        Author = new ReportedAuthor(Sub: "grace"), Text = "Cheap watches."
    };

    private readonly Content _content = new();

    private async Task<TestApp> StartAsync(HttpStatusCode status = HttpStatusCode.Created, string answer = """{"id":"rep_1"}""")
    {
        var app = await TestApp.StartAsync(services =>
        {
            services.AddHandlers(typeof(ReportTests).Assembly).AddReports<Content>();
            services.AddSingleton<IReportableContent>(_content);
        }, endpoints => endpoints.MapReports());
        app.AccountsApi = _ => FakeHttp.Reply(status, answer);
        return app;
    }

    private static Task<HttpResponseMessage> SendAsync(TestApp app, string? token, string? category = "spam", string? reason = null) =>
        app.SendAsync("POST /api/reports", token, JsonContent.Create(new { kind = "post", id = "p1", category, reason }));

    private static JsonNode? Sent(TestApp app) =>
        app.Accounts.Requests.SingleOrDefault(request => request.Line == "POST v1/reports") is { } sent ? JsonNode.Parse(sent.Body) : null;

    [Fact]
    public async Task AReportCarriesACopyOfWhatThePersonSees()
    {
        await using var app = await StartAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(app, TestApp.Token(), reason: "  Third time today ")).StatusCode);

        Assert.Equal(("post", "p1", "ada"), _content.Asked);
        var report = Sent(app)!;
        Assert.False(report.AsObject().ContainsKey("requestId"));
        Assert.Equal(("ada", "spam", "Third time today"), ((string?)report["reporter"], (string?)report["category"], (string?)report["reason"]));
        var item = report["item"]!;
        Assert.Equal(("7", "grace", "Cheap watches."), ((string?)item["version"], (string?)item["author"]!["sub"], (string?)item["text"]));
    }

    [Fact]
    public async Task EmptySubmissionIdIsRejectedBeforeForwarding()
    {
        await using var app = await StartAsync();
        using var response = await app.SendAsync("POST /api/reports", TestApp.Token(),
            JsonContent.Create(new { kind = "post", id = "p1", category = "spam" }), Guid.Empty);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(Sent(app));
    }

    [Fact]
    public async Task WhatThePersonCantSeeDoesntExist()
    {
        _content.Item = null;
        await using var app = await StartAsync();
        Assert.Equal((404, "not-found"), await (await SendAsync(app, TestApp.Token())).CodeAsync());
        Assert.Null(Sent(app));
    }

    [Fact]
    public async Task OnlyPeopleReport()
    {
        await using var app = await StartAsync();
        Assert.Equal((401, "unauthorized"), await (await SendAsync(app, null)).CodeAsync());
        Assert.Equal((403, "insufficient-scope"), await (await SendAsync(app, TestApp.Key)).CodeAsync());
        Assert.Null(_content.Asked);
    }

    [Theory]
    [InlineData("rude", "It is", "category", "Choose what is wrong with it.")]
    [InlineData(null, "It is", "category", "Choose what is wrong with it.")]
    [InlineData("other", "  ", "reason", "Say what is wrong with it.")]
    public async Task ItSaysWhatIsMissing(string? category, string reason, string member, string sentence)
    {
        await using var app = await StartAsync();
        var problem = await (await SendAsync(app, TestApp.Token(), category, reason)).ProblemAsync();
        Assert.Equal((400, sentence), (problem.GetProperty("status").GetInt32(), problem.GetProperty("detail").GetString()));
        Assert.Equal([member], problem.GetProperty("errors").EnumerateObject().Select(error => error.Name));
        Assert.Null(_content.Asked);
    }

    [Fact]
    public async Task ALongItemIsCutToWhatAccountsTakes()
    {
        _content.Item = Post with
        {
            Title = new string('t', 199) + char.ConvertFromUtf32(0x1F600),
            Text = new string('x', 12_000),
            Images = [Picture(300 * 1024 + 1), .. Enumerable.Repeat(Picture(3), 5)]
        };
        await using var app = await StartAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(app, TestApp.Token())).StatusCode);

        var item = Sent(app)!["item"]!;
        Assert.Equal(new string('t', 199), (string?)item["title"]);
        Assert.Equal(10_000, ((string)item["text"]!).Length);
        Assert.Equal(["AAAA", "AAAA", "AAAA", "AAAA"], item["images"]!.AsArray().Select(image => (string?)image!["data"]));

        static ReportedImage Picture(int bytes) => new("image/webp", new byte[bytes]);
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

    private sealed class Content : IReportableContent
    {
        public ReportedItem? Item { get; set; } = Post;

        public (string Kind, string Id, string Reporter)? Asked { get; private set; }

        public Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct)
        {
            Asked = (kind, id, reporterSub);
            return Task.FromResult(Item);
        }

        public Task SetHiddenAsync(ReportDecision decision, CancellationToken ct) => throw new NotSupportedException();
    }
}
