using System.Buffers.Text;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Contracts.Notifications;
using Jagveer.Platform.Runtime.Outbound;
using Jagveer.Platform.Runtime.Push;
using Jagveer.Platform.Tests;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class PushTests : IAsyncLifetime
{
    private const string Phone = "https://push.example.com/send/phone-1";
    private const string Laptop = "https://push.example.com/send/laptop-1";

    private static readonly NotificationItem Mention = new(Guid.NewGuid(), "Bob mentioned you", DateTimeOffset.UnixEpoch, null)
    {
        By = "Bob", Quote = "See this,\n@ada", Url = "/posts/1"
    };

    private readonly FakeClock _clock = new();
    private readonly List<(string Address, byte[] Body, Dictionary<string, string> Headers)> _posts = [];
    private TestApp _app = null!;
    private PushWorker<TestDb> _worker = null!;
    private Func<string, HttpResponseMessage> _answer = _ => new(HttpStatusCode.Created);

    private sealed class Service(PushTests test) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = await request.Content!.ReadAsByteArrayAsync(ct);
            var headers = request.Headers.Concat(request.Content.Headers).ToDictionary(header => header.Key, header => string.Join(",", header.Value));
            lock (test._posts) test._posts.Add((request.RequestUri!.AbsoluteUri, body, headers));
            return test._answer(request.RequestUri.AbsoluteUri);
        }
    }

    public Task InitializeAsync() => StartAsync(new() { ["Features:push"] = "true" });

    public async Task DisposeAsync() => await _app.DisposeAsync();

    private async Task StartAsync(Dictionary<string, string?> settings)
    {
        _app = await TestApp.StartAsync(
            services =>
            {
                var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
                services.AddSingleton<TimeProvider>(_clock);
                services.AddSingleton(InstanceConfigurationReader.ReadProduct(configuration, "stories", "push"));
                services.AddOutbound(configuration);
                services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => new Service(this));
                services.AddPush<TestDb>();
            },
            app => app.MapPush());
        _worker = ActivatorUtilities.CreateInstance<PushWorker<TestDb>>(_app.Services);
    }

    /// <summary>The example of RFC 8291, appendix A.</summary>
    [Fact]
    public void ATextIsEncryptedAsTheStandardSays()
    {
        using var mine = ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256, D = Base64Url.DecodeFromChars("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw")
        });
        var keys = new PushKeys("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg");
        var body = PushFormat.Encrypt("When I grow up, I want to be a watermelon"u8.ToArray(), keys, mine, Base64Url.DecodeFromChars("DGv6ra1nlYgDCS1FRnbzlw"));
        Assert.Equal("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_" +
            "yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN", Base64Url.EncodeToString(body));
    }

    [Fact]
    public async Task APersonIsToldOnEachOfTheirDevices()
    {
        await AddAsync("ada", Phone);
        await AddAsync("ada", Laptop);
        await AddAsync("bob", "https://push.example.com/send/bob");
        Assert.Equal(["ada", "ada", "bob"], await PeopleAsync());
        await PostAsync("ada", Mention);
        await _worker.RunAsync(default);

        Assert.Equal([Laptop, Phone], _posts.Select(post => post.Address).Order());
        var headers = _posts[0].Headers;
        Assert.Equal(("aes128gcm", "86400", 32), (headers["Content-Encoding"], headers["TTL"], headers["Topic"].Length));

        // The service can check who sends it, and only with the key that the browser got.
        var key = await KeyAsync();
        var sent = headers["Authorization"].Replace("vapid t=", "").Split(", k=");
        Assert.Equal(key, sent[1]);
        var parts = sent[0].Split('.');
        var point = Base64Url.DecodeFromChars(key);
        using var app = ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = point[1..33], Y = point[33..] } });
        Assert.True(app.VerifyData(Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"), Base64Url.DecodeFromChars(parts[2]), HashAlgorithmName.SHA256));
        var claims = JsonSerializer.Deserialize<JsonElement>(Base64Url.DecodeFromChars(parts[1]));
        Assert.Equal(("https://push.example.com", TestApp.Url, _clock.Now.AddHours(12).ToUnixTimeSeconds()),
            (claims.GetProperty("aud").GetString(), claims.GetProperty("sub").GetString(), claims.GetProperty("exp").GetInt64()));

        await _worker.RunAsync(default);
        Assert.Equal(2, _posts.Count);
    }

    [Fact]
    public void AnEntryIsShortAndSaysWhereItLeads()
    {
        Assert.Equal($$"""{"id":"{{Mention.Id}}","text":"Bob mentioned you","detail":"See this, @ada","url":"/posts/1"}""", PushFormat.Store(Mention));
        var longest = PushFormat.Store(Mention with { Text = new('語', 5000), Quote = new('語', 5000) });
        Assert.InRange(Encoding.UTF8.GetByteCount(longest), 1000, 2000);

        // Encrypted, the longest one is still within what a service takes. An address that is too long isn't part of it.
        var worst = PushFormat.Store(Mention with { Text = new('\u0001', 5000), Quote = new('\u0001', 5000), Url = "/" + new string('a', 1397) });
        Assert.EndsWith("aaa\"}", worst);
        Assert.InRange(Encoding.UTF8.GetByteCount(worst), 3800, 4096 - 103);
        Assert.DoesNotContain("url", PushFormat.Store(Mention with { Url = "/" + new string('a', 1398) }));
    }

    [Fact]
    public async Task ADeviceBelongsToWhoeverUsedItLast()
    {
        await AddAsync("ada", Phone);
        await PostAsync("ada", Mention);
        await AddAsync("bob", Phone);
        await _worker.RunAsync(default);
        Assert.Empty(_posts); // It was Ada's.

        await RemoveAsync("ada", Phone); // Not hers any more.
        await PostAsync("bob", Mention);
        await _worker.RunAsync(default);
        Assert.Single(_posts);

        await RemoveAsync("bob", Phone);
        await PostAsync("bob", Mention);
        await _worker.RunAsync(default);
        Assert.Single(_posts);
        Assert.Empty(await DevicesAsync());
    }

    [Theory]
    [InlineData(HttpStatusCode.Gone)]
    [InlineData(HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.Forbidden)] // The key was made with another App:SigningSecret.
    public async Task ADeviceThatTakesNothingMoreIsForgotten(HttpStatusCode status)
    {
        _answer = _ => new(status);
        await AddAsync("ada", Phone);
        await PostAsync("ada", Mention);
        await _worker.RunAsync(default);
        Assert.Empty(await DevicesAsync());
        await _worker.RunAsync(default);
        Assert.Single(_posts);
    }

    [Fact]
    public async Task AServiceThatIsBusyIsAskedAgainForAWhile()
    {
        _answer = _ => new(HttpStatusCode.TooManyRequests);
        await AddAsync("ada", Phone);
        await PostAsync("ada", Mention);
        await _worker.RunAsync(default);
        foreach (var wait in Push<TestDb>.Waits)
        {
            await _worker.RunAsync(default);
            _clock.Now += wait;
            await _worker.RunAsync(default);
        }
        Assert.Equal(1 + Push<TestDb>.Waits.Length, _posts.Count);
        Assert.Single(_posts.Select(post => post.Headers["Topic"]).Distinct());
        _clock.Now += TimeSpan.FromHours(2);
        await _worker.RunAsync(default);
        Assert.Equal(1 + Push<TestDb>.Waits.Length, _posts.Count);
        Assert.Single(await DevicesAsync());
    }

    [Fact]
    public async Task NobodyIsFloodedAndOldDevicesMakeRoom()
    {
        await AddAsync("ada", Phone);
        for (var i = 0; i < Push<TestDb>.MaxAnHour + 5; i++) await PostAsync("ada", Mention);
        await _worker.RunAsync(default);
        Assert.Equal(Push<TestDb>.MaxAnHour, _posts.Count);

        for (var i = 0; i < Push<TestDb>.MaxDevices; i++)
        {
            _clock.Now += TimeSpan.FromMinutes(1);
            await AddAsync("ada", $"https://push.example.com/send/{i}");
        }
        Assert.Equal(Push<TestDb>.MaxDevices, (await DevicesAsync()).Count);
        await RemoveAsync("ada", Phone);
        Assert.Equal(Push<TestDb>.MaxDevices, (await DevicesAsync()).Count); // The oldest had gone already.
    }

    [Fact]
    public async Task ADeviceWhereNobodyOpensTheAppIsForgotten()
    {
        await AddAsync("ada", Phone);
        await AddAsync("ada", Laptop);
        _clock.Now += Push<TestDb>.Unused;
        await AddAsync("ada", Laptop); // The page does this each time the app is opened.
        _clock.Now += TimeSpan.FromMinutes(1);
        await PostAsync("ada", Mention);
        await _worker.RunAsync(default);
        Assert.Equal(Laptop, Assert.Single(_posts).Address);
        Assert.Single(await DevicesAsync());
    }

    [Theory]
    [InlineData("http://push.example.com/send/1", null)]
    [InlineData("https://10.0.0.1/send/1", null)]
    [InlineData(null, null)]
    [InlineData(Phone, "short")]
    [InlineData(Phone, "BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")] // Not on the curve.
    public async Task WhatNoBrowserSendsIsRefused(string? endpoint, string? key)
    {
        using var response = await PutAsync("ada", endpoint, key);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty(await DevicesAsync());
    }

    [Fact]
    public async Task ItIsOffUntilAnOperatorDecides()
    {
        await _app.DisposeAsync();
        await StartAsync([]);
        using var key = await _app.SendAsync("GET /api/push", TestApp.Token());
        Assert.Equal(HttpStatusCode.NotFound, key.StatusCode);
        using var added = await PutAsync("ada", Phone);
        Assert.Equal(HttpStatusCode.NotFound, added.StatusCode);
        await PostAsync("ada", Mention);
        Assert.Empty(await PeopleAsync());
        await RemoveAsync("ada", Phone);
    }

    [Fact]
    public async Task OnlyAPersonHasDevices()
    {
        using var nobody = await _app.SendAsync("GET /api/push");
        Assert.Equal(HttpStatusCode.Unauthorized, nobody.StatusCode);
        using var program = await _app.SendAsync("GET /api/push", TestApp.Key);
        Assert.Equal(HttpStatusCode.Forbidden, program.StatusCode);
    }

    private async Task<string> KeyAsync()
    {
        using var response = await _app.SendAsync("GET /api/push", TestApp.Token());
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("key").GetString()!;
    }

    private Task<HttpResponseMessage> PutAsync(string sub, string? endpoint, string? key = null)
    {
        using var browser = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var point = browser.ExportParameters(false).Q;
        // As PushSubscription.toJSON() writes it.
        return _app.SendAsync("PUT /api/push", TestApp.Token(sub), JsonContent.Create(new
        {
            endpoint, expirationTime = (long?)null,
            keys = new { p256dh = key ?? Base64Url.EncodeToString([4, .. point.X!, .. point.Y!]), auth = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16)) }
        }));
    }

    private async Task AddAsync(string sub, string endpoint)
    {
        using var response = await PutAsync(sub, endpoint);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private async Task RemoveAsync(string sub, string endpoint)
    {
        using var response = await _app.SendAsync("DELETE /api/push", TestApp.Token(sub), JsonContent.Create(new { endpoint }));
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    private async Task PostAsync(string sub, NotificationItem item)
    {
        await using var scope = _app.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<IPush>().PostAsync(sub, item, default);
        await scope.ServiceProvider.GetRequiredService<TestDb>().SaveChangesAsync();
    }

    private async Task<List<string>> PeopleAsync()
    {
        await using var scope = _app.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<IPush>().People.Order().ToListAsync();
    }

    private Task<List<PushDevice>> DevicesAsync() => _app.UseDbAsync(db => db.Set<PushDevice>().AsNoTracking().ToListAsync());
}
