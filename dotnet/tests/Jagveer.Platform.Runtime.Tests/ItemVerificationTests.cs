using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Handlers;
using Jagveer.Platform.Runtime.Reports;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ItemVerificationTests
{
    private const string Route = "/internal/support/v1/stories/verify-item";
    private const string Id = "af9c83bc-e7ec-474a-aa76-38c68e79d42b";
    private readonly string _key = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private readonly Content _content = new();

    private sealed class Content : IReportableContent
    {
        public ReportedItem? Item { get; set; } = new("post", Id, "revision-3", "https://example.org/private")
        {
            Author = new(WorkspaceId: "ws_team"), Title = "private", Text = "private", Context = "private",
            Images = [new("image/webp", [1, 2])]
        };

        public (string Kind, string Id, string Subject)? Copied { get; private set; }
        public Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct)
        {
            Copied = (kind, id, reporterSub);
            return Task.FromResult(Item);
        }

        public Task SetHiddenAsync(ReportDecision decision, CancellationToken ct) => throw new NotSupportedException();
    }

    private async Task<TestApp> StartAsync(bool enabled = true, bool items = true)
    {
        Dictionary<string, string?> settings = new()
        {
            ["AdministrationSupport:Enabled"] = enabled.ToString(),
            ["AdministrationSupport:Origin"] = "https://ops.example.org",
            ["AdministrationSupport:ServiceKey"] = _key
        };
        if (items) settings["AdministrationSupport:ItemKinds:0"] = "post";
        var app = await TestApp.StartAsync(services =>
        {
            services.AddHandlers(typeof(ItemVerificationTests).Assembly).AddReports<Content>();
            services.AddSingleton<IReportableContent>(_content);
        }, endpoints => endpoints.MapReports(), settings);
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, """{"independent":true}""");
        return app;
    }

    private async Task<HttpResponseMessage> SendAsync(TestApp app, string? raw = null, string path = Route,
        string? key = null, string? header = null, string value = "present")
    {
        using var client = app.Server.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Post, path);
        if (key != "") request.Headers.Add("X-Instance-Key", key ?? _key);
        if (header != null) request.Headers.TryAddWithoutValidation(header, value);
        request.Content = new StringContent(raw ?? Body(), Encoding.UTF8, "application/json");
        return await client.SendAsync(request);
    }

    private static string Body(string kind = "post", string itemId = Id, string reviewer = "curator") =>
        JsonSerializer.Serialize(new { kind, itemId, reviewer });

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Returns_only_verified_metadata_to_this_instance(bool personal)
    {
        await using var app = await StartAsync();
        if (personal) _content.Item = _content.Item! with { Author = new(Sub: "author") };
        using var response = await SendAsync(app);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var actual = JsonSerializer.Deserialize<Dictionary<string, string>>(await response.Content.ReadAsStringAsync());
        Assert.Equal(new Dictionary<string, string>
        {
            ["kind"] = "post", ["itemId"] = Id, ["version"] = "revision-3",
            ["author"] = personal ? "author" : "workspace/ws_team"
        }, actual);
        Assert.Equal(("post", Id, "curator"), _content.Copied);
        var check = Assert.Single(app.Accounts.Requests, r => r.Line == "POST v1/workspaces/independence");
        var payload = JsonSerializer.Deserialize<Dictionary<string, string?>>(check.Body)!;
        Assert.Equal(3, payload.Count);
        Assert.Equal("curator", payload["subject"]);
        Assert.Equal(personal ? "author" : null, payload["ownerSubject"]);
        Assert.Equal(personal ? null : "ws_team", payload["workspaceId"]);
    }

    [Theory]
    [InlineData(null, "ws_team")]
    [InlineData("curator", null)]
    public async Task The_only_reviewer_also_decides_about_their_own_items(string? sub, string? workspace)
    {
        await using var app = await StartAsync();
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, """{"independent":false}""");
        _content.Item = _content.Item! with { Author = new(sub, workspace) };
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app)).StatusCode);
        using var response = await SendAsync(app, Body().Replace("}", ",\"sole\":true}"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains(sub ?? "workspace/" + workspace, await response.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, false)]
    public async Task Disabled_or_bug_only_installations_do_not_offer_verification(bool enabled, bool items)
    {
        await using var app = await StartAsync(enabled, items);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app)).StatusCode);
        Assert.Null(_content.Copied);
    }

    [Fact]
    public async Task Reject_user_credentials_browser_context_and_cross_instance_calls_before_copying()
    {
        await using var app = await StartAsync();
        foreach (var name in new[] { "Origin", "Sec-Fetch-Site", "Cookie", "Referer", "X-Customer-Link", "X-Instance-Key" })
            Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, header: name)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, header: "Authorization", value: "Bearer " + TestApp.Token())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, key: "")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, key: Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, path: Route.Replace("stories", "other"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, path: Route + "?token=link")).StatusCode);
        Assert.Null(_content.Copied);
    }

    [Fact]
    public async Task Reject_malformed_requests_unknown_kinds_and_noncanonical_ids_before_copying()
    {
        await using var app = await StartAsync();
        foreach (var raw in new[]
        {
            Body("profile"), Body("agent"), Body("comment"), Body(itemId: Id.ToUpperInvariant()),
            Body(itemId: Guid.Empty.ToString()), Body(itemId: Id.Replace("-", "")), Body(reviewer: "  "),
            Body(reviewer: "user\nname"), Body(reviewer: new string('x', 256)), "null", "{", "{}",
            Body().Replace("{", "{\"kind\":\"post\","), Body().Replace("{", "{\"version\":\"forged\","),
            new string(' ', 4096) + Body()
        })
            Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app, raw)).StatusCode);
        Assert.Null(_content.Copied);
    }

    [Fact]
    public async Task Unavailable_conflicted_or_inconsistent_items_are_not_disclosed()
    {
        await using var app = await StartAsync();
        var original = _content.Item!;
        foreach (var invalid in new ReportedItem?[]
        {
            null, original with { Kind = "profile" }, original with { Id = Guid.NewGuid().ToString() },
            original with { Version = "" }, original with { Author = null },
            original with { Author = new("author", "ws_team") }, original with { Author = new(Sub: "curator") },
            original with { Author = new(Sub: "workspace/forged") }
        })
        {
            _content.Item = invalid;
            Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app)).StatusCode);
        }
        _content.Item = original;
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, """{"independent":false}""");
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(app)).StatusCode);
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.ServiceUnavailable);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await SendAsync(app)).StatusCode);
    }
}
