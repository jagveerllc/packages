using System.Net;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class PurchaseTests
{
    private static IConfiguration Settings(string part, string? resource) =>
        new ConfigurationBuilder().AddInMemoryCollection([new($"Commerce:Resources:{part}", resource)]).Build();

    private static async Task<(TestApp App, HttpResponseMessage Response)> AskAsync(string? resource, HttpStatusCode status, string answer, string setting = "assistant")
    {
        var app = await TestApp.StartAsync(services => services.AddPurchases(Settings(setting, resource), part => part == "assistant"),
            endpoints => endpoints.MapGet("/api/ask", async (Purchases purchases, CancellationToken ct) =>
            {
                await purchases.RequireAsync("assistant", "ada", ct);
                return "answer";
            }));
        app.AccountsApi = _ => FakeHttp.Reply(status, answer);
        return (app, await app.SendAsync("GET /api/ask"));
    }

    [Fact]
    public async Task SomebodyWhoBoughtItGetsIn()
    {
        var (app, response) = await AskAsync("studio", HttpStatusCode.OK, """{"granted":true}""");
        await using var _ = app;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var asked = Assert.Single(app.Accounts.Requests, request => request.Line == "POST v1/commerce/access");
        Assert.Contains("\"product\":\"stories\"", asked.Body, StringComparison.Ordinal);
        Assert.Contains("\"resource\":\"studio\"", asked.Body, StringComparison.Ordinal);
        Assert.False(await app.Services.GetRequiredService<Purchases>().HasAsync("assistant", null, CancellationToken.None));
    }

    [Fact]
    public async Task SomebodyWhoDidNotGetsTheLink()
    {
        var (app, response) = await AskAsync("studio", HttpStatusCode.OK, """{"granted":false}""");
        await using var _ = app;
        Assert.Equal(HttpStatusCode.PaymentRequired, response.StatusCode);
        var problem = JsonSerializer.Deserialize<JsonElement>(await response.Content.ReadAsStringAsync());
        Assert.Equal("purchase-required", problem.GetProperty("code").GetString());
        Assert.Equal("https://account.example.org/marketplace?product=stories&resource=studio",
            problem.GetProperty("links").GetProperty("upgrade").GetString());
    }

    private const string Offers = """
        {"offers":[{"resource":"studio","label":"Studio","kind":"sale","amount":1500,"currency":"usd"},
        {"resource":"other","label":"Other","kind":"monthly","amount":300,"currency":"usd"}]}
        """;

    private static async Task<(TestApp App, FakeClock Clock, Purchases Purchases)> SellAsync()
    {
        var clock = new FakeClock { Now = TestApp.Start };
        var app = await TestApp.StartAsync(services => services
            .AddPurchases(Settings("assistant", "studio"), part => part == "assistant").AddSingleton<TimeProvider>(clock));
        return (app, clock, app.Services.GetRequiredService<Purchases>());
    }

    [Theory]
    [InlineData("eur", true)]
    [InlineData("kwd", true)]
    [InlineData("idr", true)]
    [InlineData("USD", false)]
    [InlineData("zzz", false)]
    [InlineData("0_0", false)]
    public async Task OnlyPricesInKnownCurrenciesAreShown(string currency, bool expected)
    {
        var (app, _, purchases) = await SellAsync();
        await using var _ = app;
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, Offers.Replace("usd", currency, StringComparison.Ordinal));
        var page = await purchases.FindAsync("assistant", CancellationToken.None);
        Assert.Equal(expected, page!.Offers.Count > 0);
    }

    [Fact]
    public async Task APageSaysWhatAPartCosts()
    {
        var (app, _, purchases) = await SellAsync();
        await using var _ = app;
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, Offers);

        var found = await purchases.FindAsync("assistant", CancellationToken.None);

        Assert.Equal("https://account.example.org/marketplace?product=stories&resource=studio", found!.Url);
        Assert.Equal([new CommerceOffer("studio", "Studio", "sale", 1500, "usd")], found.Offers);
        Assert.True(purchases.Sells("assistant"));
        Assert.False(purchases.Sells("library"));
        Assert.Null(await purchases.FindAsync("library", CancellationToken.None));
    }

    [Fact]
    public async Task APriceIsAskedForOnceAMinuteAndStaysWhileAccountsIsAway()
    {
        var (app, clock, purchases) = await SellAsync();
        await using var _ = app;
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.InternalServerError, "{}");
        Assert.Empty((await purchases.FindAsync("assistant", CancellationToken.None))!.Offers);
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, Offers);
        Assert.Empty((await purchases.FindAsync("assistant", CancellationToken.None))!.Offers);

        clock.Now += TimeSpan.FromMinutes(1);
        Assert.Single((await purchases.FindAsync("assistant", CancellationToken.None))!.Offers);

        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, """{"offers":[{"resource":"studio"}]}""");
        clock.Now += TimeSpan.FromMinutes(1);
        Assert.Single((await purchases.FindAsync("assistant", CancellationToken.None))!.Offers);
        Assert.Equal(3, app.Accounts.Requests.Count(request => request.Line == "GET v1/commerce/offers?product=stories"));
    }

    [Theory]
    [InlineData(HttpStatusCode.NotFound)]
    [InlineData(HttpStatusCode.InternalServerError)]
    public async Task PricesClearWhenSalesCloseOrAccountsStaysOffline(HttpStatusCode status)
    {
        var (app, clock, purchases) = await SellAsync();
        await using var _ = app;
        app.AccountsApi = _ => FakeHttp.Reply(HttpStatusCode.OK, Offers);
        Assert.Single((await purchases.FindAsync("assistant", default))!.Offers);
        app.AccountsApi = _ => FakeHttp.Reply(status, "{}");
        for (var minute = 1; minute <= 6; minute++)
        {
            clock.Now += TimeSpan.FromMinutes(1);
            var requests = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => purchases.FindAsync("assistant", default)));
            Assert.All(requests, page => Assert.Equal(status != HttpStatusCode.NotFound && minute < 5, page!.Offers.Count > 0));
        }
        Assert.Equal(7, app.Accounts.Requests.Count(request => request.Line == "GET v1/commerce/offers?product=stories"));
    }

    [Fact]
    public async Task ASettingMayWriteThePartWithCapitals()
    {
        var (app, response) = await AskAsync("studio", HttpStatusCode.OK, """{"granted":false}""", "Assistant");
        await using var _ = app;
        Assert.Equal(HttpStatusCode.PaymentRequired, response.StatusCode);
    }

    [Fact]
    public async Task NobodyGetsInWhileAccountsIsAway()
    {
        var (app, response) = await AskAsync("studio", HttpStatusCode.InternalServerError, "{}");
        await using var _ = app;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public async Task NothingIsForSaleWithoutAResource(string? resource)
    {
        var (app, response) = await AskAsync(resource, HttpStatusCode.InternalServerError, "{}");
        await using var _ = app;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(app.Services.GetRequiredService<Purchases>().Any);
        Assert.DoesNotContain(app.Accounts.Requests, request => request.Line.Contains("commerce", StringComparison.Ordinal));
    }

    [Fact]
    public async Task WhatWasBoughtOpensEachPartItIsThePriceOf()
    {
        await using var app = await TestApp.StartAsync(services => services.AddPurchases(new ConfigurationBuilder().AddInMemoryCollection([
            new("Commerce:Resources:assistant", "studio"), new("Commerce:Resources:exports", "studio"), new("Commerce:Resources:fonts", "fonts")
        ]).Build(), _ => true));
        var purchases = app.Services.GetRequiredService<Purchases>();
        Assert.Equal(["assistant", "exports"], purchases.PartsOf("studio").Order());
        Assert.Empty(purchases.PartsOf("Studio"));
    }

    [Fact]
    public async Task WhatPeopleSellHasItsOwnLinks()
    {
        await using var app = await TestApp.StartAsync(_ => { });
        var links = app.Services.GetRequiredService<AccountLinks>();
        var offer = new CommerceQuotedOffer("listing-1", "Tide", "stories", "story-1", "sale", 499, "usd", 1, 50);
        Assert.Equal("https://account.example.org/marketplace?product=stories&resource=story-1&offer=listing-1", links.Buy(offer));
        Assert.Equal(links.Buy(offer) + "&artifact=short%20story", links.Buy(offer with { ArtifactType = "short story" }));
        Assert.Equal("https://account.example.org/marketplace?product=stories&resource=story-1&view=sell", links.Selling("story-1"));
    }

    [Theory]
    [InlineData("asistant", "studio")]
    [InlineData("assistant", "Studio")]
    [InlineData("assistant", "a b")]
    [InlineData("assistant:name", "studio")]
    public void AMistakeStopsTheStart(string part, string resource) => Assert.Throws<InvalidOperationException>(() =>
        new ServiceCollection().AddPurchases(Settings(part, resource), name => name == "assistant"));
}
