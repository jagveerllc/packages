using System.Runtime.CompilerServices;
using System.Threading.RateLimiting;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class RateLimitTests
{
    [Fact]
    public void IPv6PrivacyAddressesShareOneNetworkLimit()
    {
        static string Key(string address)
        {
            var context = new Microsoft.AspNetCore.Http.DefaultHttpContext();
            context.Connection.RemoteIpAddress = System.Net.IPAddress.Parse(address);
            return RateLimitSetup.AddressOf(context);
        }

        Assert.Equal(Key("2001:db8:0:1::123"), Key("2001:db8:0:1::456"));
        Assert.NotEqual(Key("2001:db8:0:1::123"), Key("2001:db8:0:2::123"));
        Assert.Equal(Key("192.0.2.1"), Key("::ffff:192.0.2.1"));
    }

    private static async Task<string> SendAsync(TestApp app, int times, string request, string? token = null)
    {
        var statuses = new int[times];
        for (var i = 0; i < times; i++) statuses[i] = (int)(await app.SendAsync(request, token)).StatusCode;
        return string.Join(' ', statuses);
    }

    [Fact]
    public async Task TheAnswerSaysHowLongToWait()
    {
        await using var app = await TestApp.StartAsync(settings: new() { ["RateLimits:Agent"] = "2" });
        Assert.Equal("200 200 429", await SendAsync(app, 3, "GET /api/stories", TestApp.Key));
        var refused = await app.SendAsync("GET /mcp", TestApp.Key);
        Assert.Equal((429, "rate-limited"), await refused.CodeAsync());
        var wait = (await refused.ProblemAsync()).GetProperty("retryAfter").GetInt64();
        Assert.InRange(wait, 1, 60);
        Assert.Equal(TimeSpan.FromSeconds(wait), refused.Headers.RetryAfter?.Delta);
        // The person can go on.
        Assert.Equal("200 200 200", await SendAsync(app, 3, "GET /api/stories", TestApp.Token()));
    }

    [Fact]
    public async Task GuessingAKeyStopsBeforeItIsLookedUp()
    {
        await using var app = await TestApp.StartAsync(settings: new() { ["RateLimits:Address"] = "2" });
        Assert.Equal("401 401 429", await SendAsync(app, 3, "GET /api/stories", "stories_key_guess"));
        Assert.Equal(429, (int)(await app.SendAsync("GET /mcp")).StatusCode);
        Assert.Equal("200 200 200", await SendAsync(app, 3, "GET /api/me", TestApp.Token()));
    }

    [Fact]
    public async Task EachPersonHasTheirOwnCountForEachName()
    {
        await using var app = await TestApp.StartAsync(endpoints: routes =>
        {
            routes.MapGet("/api/export", () => "").RequireAuthorization().Limit("export", 1);
            routes.MapGet("/api/export-all", () => "").RequireAuthorization().Limit("export", 1);
            routes.MapGet("/api/invite", () => "").RequireAuthorization().LimitSensitive();
        }, settings: new() { ["RateLimits:Sensitive"] = "2" });
        Assert.Equal("200 429", await SendAsync(app, 2, "GET /api/export", TestApp.Token()));
        Assert.Equal(429, (int)(await app.SendAsync("GET /api/export-all", TestApp.Token())).StatusCode);
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/export", TestApp.Token("grace"))).StatusCode);
        Assert.Equal("200 200 429", await SendAsync(app, 3, "GET /api/invite", TestApp.Token()));
    }

    [Fact]
    public async Task AnAppCanCountInItsOwnWay()
    {
        await using var app = await TestApp.StartAsync(endpoints: routes =>
        {
            routes.MapGet("/api/pages", () => "").Limit("pages", _ => Bucket(2));
            routes.MapGet("/api/pictures", () => "").Limit("pictures", _ => Bucket(1));
        });
        Assert.Equal("200 200 429", await SendAsync(app, 3, "GET /api/pages"));
        Assert.Equal("200 429", await SendAsync(app, 2, "GET /api/pictures", TestApp.Token()));

        static RateLimitPartition<string> Bucket(int size) => RateLimitPartition.GetTokenBucketLimiter("everybody", _ => new()
        {
            TokenLimit = size, TokensPerPeriod = 1, ReplenishmentPeriod = TimeSpan.FromHours(1), QueueLimit = 0
        });
    }

    [Fact]
    public async Task ALimitThatNothingAppliesIsAnError()
    {
        var wrong = await Assert.ThrowsAsync<InvalidOperationException>(() => TestApp.StartAsync(endpoints: routes =>
        {
            routes.MapGet("/api/pages", () => "").RequireRateLimiting("pages");
            routes.MapGet("/api/pictures", () => "").RequireRateLimiting("pages");
        }));
        Assert.Contains("/api/pages", wrong.Message);
        Assert.Contains("/api/pictures", wrong.Message);
    }

    [Fact]
    public async Task ALimitThatIsNotUsedAnymoreIsGone()
    {
        var (one, other) = (new Limiter(), new Limiter());
        using (new RateLimitSetup.BothLimits(one, other)) Assert.False(one.IsGone || other.IsGone);
        Assert.True(one.IsGone && other.IsGone);

        (one, other) = (new Limiter(), new Limiter());
        // How the limiter of all partitions does it.
        await new RateLimitSetup.BothLimits(one, other).DisposeAsync();
        Assert.True(one.IsGone && other.IsGone);
    }

    private sealed class Limiter : RateLimiter
    {
        public bool IsGone { get; private set; }

        public override TimeSpan? IdleDuration => null;

        public override RateLimiterStatistics? GetStatistics() => null;

        protected override RateLimitLease AttemptAcquireCore(int permitCount) => throw new NotSupportedException();

        protected override ValueTask<RateLimitLease> AcquireAsyncCore(int permitCount, CancellationToken cancellationToken) => throw new NotSupportedException();

        protected override void Dispose(bool disposing) => IsGone = true;
    }

    [Fact]
    public async Task AStoppedAppLeavesTheMemory()
    {
        var services = await UseAsync();
        for (var i = 0; i < 50 && services.IsAlive; i++)
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
            await Task.Delay(20);
        }
        Assert.False(services.IsAlive);

        [MethodImpl(MethodImplOptions.NoInlining)]
        static async Task<WeakReference> UseAsync()
        {
            await using var app = await TestApp.StartAsync(
                services => services.ConfigureHttpClientDefaults(http => http.SetHandlerLifetime(Timeout.InfiniteTimeSpan)),
                routes => routes.MapGet("/api/export", () => "").RequireAuthorization().Limit("export", 1));
            Assert.Equal("200 429", await SendAsync(app, 2, "GET /api/export", TestApp.Token()));
            return new WeakReference(app.Services);
        }
    }

    [Theory]
    [InlineData("Address")]
    [InlineData("Agent")]
    [InlineData("Sensitive")]
    public async Task ALimitOfNothingOrWithoutEndStopsTheStart(string limit)
    {
        foreach (var wrong in new[] { "0", "1000001" })
            await Assert.ThrowsAsync<OptionsValidationException>(() => TestApp.StartAsync(settings: new() { ["RateLimits:" + limit] = wrong }));
        await using var app = await TestApp.StartAsync(settings: new() { ["RateLimits:" + limit] = "1000000" });
    }
}
