using System.Net;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class CreatorSalesTests
{
    private const string Key = "a-delivery-check-key-for-the-tests-only";
    private const string Resource = "story-6f650196fd384410bbde0a277a426dc6";
    private static readonly DeliveryCheckRequest Asked = new("0d1c5a3a4d0b4c61a4cf3ad2b0e6b0a1", "stories", Resource, "sale", "v7", "ada");

    private static Task<TestApp> StartAsync(string? on = "true", string? key = Key) => TestApp.StartAsync(services => services.AddCreatorSales<Shelf>(
        new ConfigurationBuilder().AddInMemoryCollection([new("Commerce:CreatorSales", on), new("Commerce:DeliveryCheckKey", key)]).Build()),
        endpoints => endpoints.MapCreatorSales());

    private static async Task<HttpResponseMessage> AskAsync(TestApp app, string body, string? key = Key, string type = "application/json")
    {
        using var content = new StringContent(body, Encoding.UTF8, type);
        if (key is not null) content.Headers.Add(DeliveryCheckRequest.KeyHeader, key);
        return await app.SendAsync($"POST {DeliveryCheckRequest.Path}", body: content);
    }

    private static string Json(DeliveryCheckRequest request) => JsonSerializer.Serialize(request, JsonSerializerOptions.Web);

    [Fact]
    public async Task AccountsHearsWhetherTheAppCanDeliver()
    {
        await using var app = await StartAsync();
        var ready = await AskAsync(app, Json(Asked));
        Assert.Equal((HttpStatusCode.NoContent, Asked.Id), (ready.StatusCode, ready.Headers.GetValues(DeliveryCheckRequest.ReceiptHeader).Single()));
        Assert.True(ready.Headers.CacheControl!.NoStore);

        var not = await AskAsync(app, Json(Asked with { Version = "v6" }));
        Assert.Equal((HttpStatusCode.NotFound, false), (not.StatusCode, not.Headers.Contains(DeliveryCheckRequest.ReceiptHeader)));
    }

    [Fact]
    public async Task NobodyElseGetsAnotherAnswerThanFromAnAddressThatDoesNotExist()
    {
        await using var app = await StartAsync();
        foreach (var key in new[] { null, "", Key + "x", Key[..^1] })
            Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, Json(Asked), key)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, "{", key: null)).StatusCode);
    }

    [Fact]
    public async Task WhatIsNotAQuestionAboutThisAppIsNotFound()
    {
        await using var app = await StartAsync();
        foreach (var asked in new[]
        {
            Asked with { Product = "songs" }, Asked with { Kind = "monthly" }, Asked with { Resource = "" }, Asked with { Resource = new('a', 64) },
            Asked with { Version = "" }, Asked with { Subject = "" }, Asked with { Id = "1" }
        })
            Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, Json(asked))).StatusCode);
        foreach (var body in new[] { "", "{", "null", "[]", "{}" })
            Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, Json(Asked), type: "text/plain")).StatusCode);
    }

    [Fact]
    public async Task WithoutSalesTheAddressDoesNotExist()
    {
        await using var app = await StartAsync(on: null, key: null);
        Assert.Equal(HttpStatusCode.NotFound, (await AskAsync(app, Json(Asked))).StatusCode);
        Assert.False(app.Services.GetRequiredService<CreatorSalesOptions>().CreatorSales);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("too-short")]
    [InlineData("a key with spaces that is long enough to count")]
    public async Task SalesDoNotStartWithoutAKey(string? key)
    {
        var refused = await Assert.ThrowsAsync<OptionsValidationException>(() => StartAsync(key: key));
        Assert.Contains("Commerce:DeliveryCheckKey", refused.Message, StringComparison.Ordinal);
    }

    /// <summary>The app: it delivers the seventh version of one story.</summary>
    private sealed class Shelf : IDelivery
    {
        public Task<bool> IsReadyAsync(DeliveryCheckRequest request, CancellationToken ct) =>
            Task.FromResult(request is { Resource: Resource, Version: "v7" });
    }
}
