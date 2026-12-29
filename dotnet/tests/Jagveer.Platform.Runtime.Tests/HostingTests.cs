using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ModelContextProtocol;
using ModelContextProtocol.Server;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary>Tests that read the console, which is one for the whole process: nothing else runs beside them.</summary>
[CollectionDefinition(nameof(ConsoleTests), DisableParallelization = true)]
public sealed class ConsoleTests;

[Collection(nameof(ConsoleTests))]
public sealed class HostingTests
{
    private static Task<TestApp> StartAsync(Dictionary<string, string?>? settings = null) => TestApp.StartAsync(
        endpoints: app => app.MapGet("/api/client", (HttpContext context) => $"{context.Request.Scheme} {context.Connection.RemoteIpAddress} {context.Request.Host}"),
        settings: settings);

    private static async Task<string> ClientAsync(TestApp app, string from, string forwardedFor)
    {
        var context = await app.Server.SendAsync(request =>
        {
            request.Request.Path = "/api/client";
            request.Request.Host = new("stories.example.org");
            request.Request.Headers["X-Forwarded-For"] = forwardedFor;
            request.Request.Headers["X-Forwarded-Proto"] = "https";
            request.Request.Headers["X-Forwarded-Host"] = "evil.example.org";
            request.Connection.RemoteIpAddress = IPAddress.Parse(from);
        });
        using var reader = new StreamReader(context.Response.Body);
        return await reader.ReadToEndAsync();
    }

    [Fact]
    public async Task OnlyAKnownProxySaysWhoTheClientIs()
    {
        await using var app = await StartAsync(new()
        {
            ["ForwardedHeaders:KnownNetworks:0"] = "10.0.0.0/8", ["ForwardedHeaders:KnownNetworks:1"] = "203.0.113.5", ["ForwardedHeaders:ForwardLimit"] = "2"
        });
        Assert.Equal("https 198.51.100.7 stories.example.org", await ClientAsync(app, "10.1.1.1", "192.0.2.66, 198.51.100.7, 203.0.113.5"));
        Assert.Equal("http 192.0.2.1 stories.example.org", await ClientAsync(app, "192.0.2.1", "198.51.100.7"));
    }

    [Fact]
    public async Task ByDefaultTheProxyIsOnThisComputer()
    {
        await using var app = await StartAsync();
        Assert.Equal("https 198.51.100.7 stories.example.org", await ClientAsync(app, "127.0.0.1", "198.51.100.7"));
        Assert.Equal("http 10.1.1.1 stories.example.org", await ClientAsync(app, "10.1.1.1", "198.51.100.7"));
    }

    [Theory]
    [InlineData("ForwardedHeaders:KnownNetworks:0", "10.0.0.0/99")]
    [InlineData("ForwardedHeaders:KnownNetworks:0", "proxy")]
    [InlineData("ForwardedHeaders:ForwardLimit", "0")]
    public async Task AProxyThatCannotBeReadStopsTheStart(string key, string value) =>
        await Assert.ThrowsAsync<OptionsValidationException>(() => StartAsync(new() { [key] = value }));

    [Fact]
    public async Task AStartWarnsOfNothing()
    {
        await using var app = await StartAsync();
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/open")).StatusCode);
        Assert.DoesNotContain(app.Log.Entries, entry => entry.Level >= LogLevel.Warning);
    }

    [Fact]
    public async Task HealthIsAWord()
    {
        await using var app = await StartAsync();
        foreach (var path in new[] { "/health/live", "/health/ready" })
        {
            var response = await app.SendAsync("GET " + path);
            Assert.Equal((HttpStatusCode.OK, "Healthy"), (response.StatusCode, await response.Content.ReadAsStringAsync()));
        }
        Assert.Equal(404, (int)(await app.SendAsync("GET /health")).StatusCode);
    }

    [Fact]
    public async Task AnswersOfTheApiAreNotKept()
    {
        await using var app = await StartAsync();
        var response = await app.SendAsync("GET /api/open");
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.Equal(["nosniff"], response.Headers.GetValues("X-Content-Type-Options"));
        var refused = await app.SendAsync("GET /api/me");
        Assert.Equal((401, "no-store"), ((int)refused.StatusCode, refused.Headers.CacheControl!.ToString()));
    }

    [Fact]
    public async Task AProblemIsNotKeptAndAnEndpointCanSayOtherwise()
    {
        await using var app = await TestApp.StartAsync(endpoints: app =>
        {
            app.MapGet("/api/gone", (HttpContext context) =>
            {
                context.Response.Headers.CacheControl = "public, max-age=60";
                throw new RuleException(410);
            });
            app.MapGet("/api/picture", (HttpContext context) => context.Response.Headers.CacheControl = "public, max-age=60");
            app.MapGet("/.well-known/oauth-authorization-server", (HttpContext context) => context.Response.Headers.CacheControl = "public, max-age=300");
            app.MapPost("/mcp", () => "{}");
            app.MapGet("/page", () => "a page");
            app.MapGet("/api/card", (HttpContext context) => context.Response.Headers.ContentSecurityPolicy = "frame-ancestors *");
        });
        var gone = await app.SendAsync("GET /api/gone");
        Assert.Equal((410, "no-store"), ((int)gone.StatusCode, gone.Headers.CacheControl!.ToString()));
        Assert.Equal(["nosniff"], gone.Headers.GetValues("X-Content-Type-Options"));
        Assert.Equal(["DENY"], gone.Headers.GetValues("X-Frame-Options"));
        Assert.Equal("public, max-age=60", (await app.SendAsync("GET /api/picture")).Headers.CacheControl!.ToString());
        Assert.False((await app.SendAsync("GET /api/card")).Headers.Contains("X-Frame-Options"));
        // Assistants ask at these two, outside /api.
        foreach (var (request, kept) in new[] { ("GET /.well-known/oauth-authorization-server", "public, max-age=300"), ("POST /mcp", "no-store") })
        {
            var answer = await app.SendAsync(request);
            Assert.Equal(kept, answer.Headers.CacheControl!.ToString());
            Assert.Equal(["nosniff"], answer.Headers.GetValues("X-Content-Type-Options"));
            Assert.Equal(["DENY"], answer.Headers.GetValues("X-Frame-Options"));
        }
        Assert.False((await app.SendAsync("GET /page")).Headers.Contains("X-Content-Type-Options"));
    }

    /// <summary>What the host of an app in this environment writes to the console when it logs.</summary>
    private static string Logged(string environment, Action<ILogger> log, string? formatter = null)
    {
        var console = Console.Out;
        using var written = new StringWriter();
        Console.SetOut(written);
        try
        {
            var builder = Host.CreateApplicationBuilder(new HostApplicationBuilderSettings { EnvironmentName = environment });
            if (formatter is not null) builder.Configuration["Logging:Console:FormatterName"] = formatter;
            builder.Services.AddHosting<TestDb>(builder.Configuration);
            // Stopping the host writes what waits.
            using (var host = builder.Build()) log(host.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Stories.Worker"));
            return written.ToString();
        }
        finally
        {
            Console.SetOut(console);
        }
    }

    [Fact]
    public void ALogServiceReadsOneObjectPerLine()
    {
        Exception thrown;
        try { throw new InvalidOperationException("No \"ink\"\nleft"); }
        catch (Exception ex) { thrown = ex; }

        var lines = Logged("Production", log =>
        {
            log.LogWarning("Story {Title} is late", "Été\n{\"severity\":\"CRITICAL\"}");
            log.LogError(LogEvents.CorrectByHand, thrown, "Couldn't print");
        }).Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(line => JsonDocument.Parse(line).RootElement).ToList();

        Assert.Equal(2, lines.Count);
        Assert.Equal(["time", "severity", "category", "message"], lines[0].EnumerateObject().Select(member => member.Name));
        Assert.Equal(("WARNING", "Stories.Worker"), (lines[0].GetProperty("severity").GetString(), lines[0].GetProperty("category").GetString()));
        Assert.Equal("Story Été\n{\"severity\":\"CRITICAL\"} is late", lines[0].GetProperty("message").GetString());
        Assert.InRange(lines[0].GetProperty("time").GetDateTimeOffset(), DateTimeOffset.UtcNow.AddMinutes(-1), DateTimeOffset.UtcNow);
        // Alerts look for these two, so they never change.
        Assert.Equal(("ERROR", 7001), (lines[1].GetProperty("severity").GetString(), lines[1].GetProperty("eventId").GetInt32()));
        Assert.Equal($"Couldn't print\n{thrown}", lines[1].GetProperty("message").GetString());
        Assert.Contains("   at ", lines[1].GetProperty("message").GetString());
    }

    /// <summary>The library itself writes these lines, so this fails when it names its log or its exceptions differently.</summary>
    [Fact]
    public async Task AToolThatSaysNoIsNoError()
    {
        var console = Console.Out;
        using var written = new StringWriter();
        Console.SetOut(written);
        try
        {
            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
            builder.WebHost.UseTestServer();
            builder.Services.AddHosting<TestDb>(builder.Configuration);
            builder.Services.AddMcpServer().WithHttpTransport(http => http.Stateless = true).WithTools(
            [
                McpServerTool.Create(string () => throw new McpException("This story isn't yours."), new() { Name = "publish" }),
                McpServerTool.Create(string () => throw new InvalidOperationException("The printer is on fire."), new() { Name = "print" })
            ]);
            await using var app = builder.Build();
            app.MapMcp("/mcp");
            await app.StartAsync();
            using var client = app.GetTestClient();
            client.DefaultRequestHeaders.Add("Accept", "application/json, text/event-stream");
            foreach (var tool in new[] { "publish", "print", "unknown" })
                await client.PostAsJsonAsync("/mcp", new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = tool, arguments = new { } } });
            await app.StopAsync();
        }
        finally
        {
            Console.SetOut(console);
        }

        var lines = written.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(line => JsonDocument.Parse(line).RootElement)
            .Select(line => (Severity: line.GetProperty("severity").GetString(), Message: line.GetProperty("message").GetString()!)).ToList();
        var refusals = lines.Where(line => line.Message.Contains("This story isn't yours.") || line.Message.Contains("Unknown tool")).ToList();
        Assert.True(refusals.Count >= 2);
        Assert.All(refusals, line => Assert.Equal("INFO", line.Severity));
        Assert.All(refusals, line => Assert.DoesNotContain("   at ", line.Message));
        // What a tool didn't expect is still for somebody to look at.
        Assert.Contains("The printer is on fire.", Assert.Single(lines, line => line.Severity == "ERROR").Message);
    }

    [Theory]
    [InlineData("Development", null)]
    [InlineData("Production", "simple")]
    public void ADeveloperReadsText(string environment, string? formatter) =>
        Assert.StartsWith("info: Stories.Worker[0]", Logged(environment, log => log.LogInformation("Printed"), formatter));
}
