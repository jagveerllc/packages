using System.Net;
using System.Text;
using Jagveer.Platform.Runtime.Outbound;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class OutboundTests : IAsyncLifetime
{
    private readonly WebApplication _server;
    private readonly List<string> _headers = [];
    private int _port;

    public OutboundTests()
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        _server = builder.Build();
        _server.Urls.Add("http://127.0.0.1:0");
        _server.MapGet("/page", (HttpContext context) =>
        {
            _headers.AddRange(context.Request.Headers.Select(header => $"{header.Key}: {header.Value}"));
            return Results.Text("héllo", "text/plain", Encoding.Latin1);
        });
        _server.MapGet("/to", (string url) => Results.Redirect(url));
        _server.MapPost("/to", (string url) => Results.Redirect(url));
        _server.MapGet("/loop", () => Results.Redirect("/loop"));
        _server.MapGet("/long", () => new string('x', 5000));
        _server.MapGet("/busy", (HttpContext context) =>
        {
            context.Response.Headers.RetryAfter = "7";
            return Results.StatusCode(429);
        });
        _server.MapGet("/compressed", (HttpContext context, string by) =>
        {
            context.Response.Headers.ContentEncoding = by;
            return "This isn't.";
        });
        _server.MapGet("/nowhere", (HttpContext context) =>
        {
            context.Response.Headers.Location = "//host:99999999/";
            return Results.StatusCode(302);
        });
        _server.MapGet("/slow", async (HttpContext context, CancellationToken ct) =>
        {
            await context.Response.WriteAsync("now", ct);
            await context.Response.Body.FlushAsync(ct);
            await Task.Delay(TimeSpan.FromSeconds(30), ct);
        });
    }

    public async Task InitializeAsync()
    {
        await _server.StartAsync();
        _port = new Uri(_server.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()).Port;
    }

    public async Task DisposeAsync() => await _server.DisposeAsync();

    /// <summary>Hosts of <c>.test</c> are this computer. The others are where the test says.</summary>
    private static OutboundHttp Create(string leadsTo = "127.0.0.1", params string[] allowed)
    {
        var services = new ServiceCollection();
        services.AddOutbound(new ConfigurationBuilder().AddInMemoryCollection(
            allowed.Select((host, i) => KeyValuePair.Create<string, string?>($"Outbound:AllowedHosts:{i}", host))).Build());
        services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(provider => OutboundHttp.CreateHandler(
            provider.GetRequiredService<IOptions<OutboundOptions>>().Value, (_, _) => Task.FromResult(new[] { IPAddress.Parse(leadsTo) })));
        return services.BuildServiceProvider().GetRequiredService<OutboundHttp>();
    }

    private string Url(string path, string host = "one.test") => $"http://{host}:{_port}{path}";

    [Theory]
    [InlineData("8.8.8.8", true)]
    [InlineData("2606:4700::1111", true)]
    [InlineData("::ffff:8.8.8.8", true)]
    [InlineData("64:ff9b::808:808", true)]
    [InlineData("0.0.0.0", false)]
    [InlineData("10.1.2.3", false)]
    [InlineData("100.64.0.1", false)]
    [InlineData("127.0.0.1", false)]
    [InlineData("169.254.169.254", false)]
    [InlineData("172.31.0.1", false)]
    [InlineData("192.168.1.1", false)]
    [InlineData("168.63.129.16", false)]
    [InlineData("198.18.0.1", false)]
    [InlineData("224.0.0.1", false)]
    [InlineData("255.255.255.255", false)]
    [InlineData("::", false)]
    [InlineData("::1", false)]
    [InlineData("::7f00:1", false)]
    [InlineData("::ffff:10.0.0.1", false)]
    [InlineData("::ffff:0:a00:1", false)]
    [InlineData("64:ff9b::a9fe:a9fe", false)]
    [InlineData("64:ff9b:1::808:808", false)]
    [InlineData("2002:a00:1::1", false)]
    [InlineData("2001:0:808:808::1", false)]
    [InlineData("fd00::1", false)]
    [InlineData("fe80::1", false)]
    [InlineData("fec0::1", false)]
    [InlineData("ff02::1", false)]
    public void OnlyPublicAddressesCanBeReached(string address, bool reachable) =>
        Assert.Equal(reachable, OutboundAddresses.MayReach(IPAddress.Parse(address), listed: false));

    [Theory]
    [InlineData("10.1.2.3", true)]
    [InlineData("100.64.0.1", true)]
    [InlineData("127.0.0.1", true)]
    [InlineData("fd00::1", true)]
    [InlineData("8.8.8.8", true)]
    [InlineData("169.254.169.254", false)]
    [InlineData("::ffff:169.254.169.254", false)]
    [InlineData("100.100.100.200", false)]
    [InlineData("fd00:ec2::254", false)]
    [InlineData("fd20:ce::254", false)]
    [InlineData("fd00:ec2::254%1", false)]
    [InlineData("fe80::1", false)]
    [InlineData("64:ff9b::a00:1", false)]
    [InlineData("0.0.0.0", false)]
    public void AListedHostMayBeInAPrivateNetworkButNeverACloudsOwnService(string address, bool reachable) =>
        Assert.Equal(reachable, OutboundAddresses.MayReach(IPAddress.Parse(address), listed: true));

    [Fact]
    public async Task AnAnswerSaysWhereItCameFrom()
    {
        var response = await Create(allowed: ["one.test", "two.test"]).SendAsync(new(Url("/to?url=" + Url("/page", "two.test")))
        {
            Headers = [new("Authorization", "secret"), new("If-None-Match", "\"1\""), new("Host", "three.test")]
        }, CancellationToken.None);
        Assert.Equal((HttpStatusCode.OK, "héllo", "two.test"), (response.Status, response.Text, response.Url.Host));
        Assert.Contains("If-None-Match: \"1\"", _headers);
        Assert.Contains($"Host: two.test:{_port}", _headers);
        Assert.DoesNotContain(_headers, header => header.Contains("secret"));
    }

    [Fact]
    public async Task ARedirectOnTheSameSiteKeepsTheHeaders()
    {
        await Create(allowed: "one.test").SendAsync(
            new(Url("/to?url=/page")) { Headers = [new("Authorization", "secret")] }, CancellationToken.None);
        Assert.Contains("Authorization: secret", _headers);
    }

    [Fact]
    public async Task APostWithoutABodyIsNotRedirected()
    {
        var response = await Create(allowed: "one.test").SendAsync(new(Url("/to?url=/page"), HttpMethod.Post), CancellationToken.None);
        Assert.Equal(HttpStatusCode.Redirect, response.Status);
        Assert.Empty(_headers);
    }

    [Fact]
    public async Task ABodyIsNeverSentOn()
    {
        var response = await Create(allowed: "one.test").SendAsync(
            new(Url("/to?url=/page"), HttpMethod.Post) { Content = new StringContent("{}") }, CancellationToken.None);
        Assert.Equal(HttpStatusCode.Redirect, response.Status);
        Assert.Empty(_headers);
    }

    [Theory]
    [InlineData("<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?>", null, "iso-8859-1")]
    [InlineData("<?xml version='1.0' encoding='utf-8'?>", "iso-8859-1", "iso-8859-1")]
    [InlineData("<?xml version='1.0' encoding='klingon'?>", null, "utf-8")]
    [InlineData("<?xml version='1.0' encoding='utf-7'?>", "utf-7", "utf-8")]
    [InlineData("<?xml version=\"1.0\"?>", null, "utf-8")]
    [InlineData("<?xml version='1.0' encoding='utf-16'?>", null, "utf-8")]
    [InlineData("<p>", null, "utf-8")]
    public async Task AnXmlFileMayNameItsOwnEncoding(string start, string? header, string encoding)
    {
        using var message = new HttpResponseMessage { Content = new ByteArrayContent(Encoding.GetEncoding(encoding).GetBytes(start + "<a>é</a>")) };
        message.Content.Headers.ContentType = new("text/xml") { CharSet = header };
        var body = await message.Content.ReadAsByteArrayAsync();
        var answer = new OutboundResponse(HttpStatusCode.OK, new("https://news.example.org"), body, message.Headers, message.Content.Headers);
        Assert.EndsWith("<a>é</a>", answer.Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ARefusalIsAnAnswerToo()
    {
        var response = await Create(allowed: "one.test").SendAsync(new(Url("/busy")), CancellationToken.None);
        Assert.Equal((HttpStatusCode.TooManyRequests, false, TimeSpan.FromSeconds(7)), (response.Status, response.IsSuccess, response.RetryAfter));
    }

    [Theory]
    [InlineData("/page", "one.example", false, "public internet")] // not listed, and it leads to this computer
    [InlineData("/to?url=http://10.0.0.1/", "one.test", false, "public internet")]
    [InlineData("/to?url=ftp://files.test/", "one.test", false, "https://")]
    [InlineData("/loop", "one.test", false, "redirects too often")]
    [InlineData("/long", "one.test", false, "longer than 4 KB")]
    [InlineData("/slow", "one.test", true, "within 1 seconds")]
    [InlineData("/compressed?by=gzip", "one.test", true, "can't be read")]
    [InlineData("/compressed?by=deflate", "one.test", true, "can't be read")]
    [InlineData("/compressed?by=br", "one.test", true, "can't be read")]
    [InlineData("/nowhere", "one.test", false, "address that can't be read")]
    public async Task NoAnswerSaysWhy(string path, string host, bool mayWorkLater, string why)
    {
        var refusal = await Assert.ThrowsAsync<OutboundException>(() => Create(allowed: "one.test").SendAsync(
            new(Url(path, host)) { MaxBytes = 4096, Timeout = TimeSpan.FromSeconds(1) }, CancellationToken.None));
        Assert.Contains(why, refusal.Message);
        Assert.Equal(mayWorkLater, refusal.MayWorkLater);
    }

    [Fact]
    public async Task TheAppCanHaveARuleOfItsOwn()
    {
        var refusal = await Assert.ThrowsAsync<OutboundException>(() => Create(allowed: ["one.test", "two.test"]).SendAsync(
            new(Url("/to?url=" + Url("/page", "two.test"))) { MayVisit = url => url.Host == "one.test" }, CancellationToken.None));
        Assert.Contains("two.test", refusal.Message);
        Assert.Empty(_headers);
    }

    [Fact]
    public async Task WhoeverAsksCanStop()
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromMilliseconds(200));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Create(allowed: "one.test").SendAsync(new(Url("/slow")), stop.Token));
    }

    [Theory]
    [InlineData("https://example.org/feed", true)]
    [InlineData(" http://example.org ", true)]
    [InlineData("http://jira.internal", true)]
    [InlineData("http://10.0.0.9/", true)]
    [InlineData("http://10.0.0.8/", false)]
    [InlineData("http://localhost:5000/", false)]
    [InlineData("http://[::1]/", false)]
    [InlineData("http://2130706433/", false)]
    [InlineData("https://ada:secret@example.org/", false)]
    [InlineData("file:///etc/passwd", false)]
    [InlineData("example.org", false)]
    [InlineData(null, false)]
    public void AnAddressIsCheckedWhenItIsEntered(string? url, bool usable) =>
        Assert.Equal(usable, Create(allowed: ["jira.internal", "10.0.0.9"]).Check(url) is null);

    [Theory]
    [InlineData("https://jira.internal")]
    [InlineData("jira.internal:8443")]
    [InlineData("*.internal")]
    public void AListedHostIsAName(string entry) => Assert.Throws<OptionsValidationException>(() => Create(allowed: entry).Check("http://10.0.0.1"));
}
