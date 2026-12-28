using System.Security.Claims;
using System.Threading.RateLimiting;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.RateLimits;

public static class RateLimitSetup
{
    /// <summary>The limits that <c>UseAccounts()</c> applies, and 429 <c>rate-limited</c> as the answer of every limit.</summary>
    public static IServiceCollection AddRateLimits(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<RateLimitOptions>().Bind(configuration.GetSection(RateLimitOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<RateLimitOptions>, RateLimitOptionsValidator>());
        return services.AddSingleton<AgentLimits>().AddSingleton<EndpointLimits>();
    }

    /// <summary>
    /// Lets each person, or each address of people who aren't signed in, do this so many times a minute.
    /// </summary>
    /// <param name="name">Endpoints with the same name share the count.</param>
    /// <param name="atOnce">
    /// How many of them each person can have running at the same time, for what takes long: an <see cref="EventStream"/>, or a
    /// question to an AI model.
    /// </param>
    public static TBuilder Limit<TBuilder>(this TBuilder endpoint, string name, int perMinute, int? atOnce = null)
        where TBuilder : IEndpointConventionBuilder =>
        endpoint.Limit(name, context => PerPerson(context, perMinute, atOnce));

    /// <summary>For what isn't counted by person and minute: who shares a count, and its limiter, which must not queue.</summary>
    /// <param name="name">Endpoints with the same name share the counts.</param>
    public static TBuilder Limit<TBuilder>(this TBuilder endpoint, string name, Func<HttpContext, RateLimitPartition<string>> partition)
        where TBuilder : IEndpointConventionBuilder =>
        endpoint.WithMetadata(new EndpointLimit(name, partition));

    /// <summary>For making teams, keys, invitations and other things people rarely do: <c>RateLimits:Sensitive</c>.</summary>
    public static TBuilder LimitSensitive<TBuilder>(this TBuilder endpoint) where TBuilder : IEndpointConventionBuilder =>
        endpoint.Limit("sensitive", context =>
            PerPerson(context, context.RequestServices.GetRequiredService<IOptions<RateLimitOptions>>().Value.Sensitive));

    internal static RateLimitedException Refusal(this RateLimitLease lease) =>
        // Without one, too many are running at once, and nobody knows when the first of them ends.
        new(lease.TryGetMetadata(MetadataName.RetryAfter, out var wait) ? wait : TimeSpan.FromSeconds(5));

    internal static RateLimitPartition<TKey> PerMinute<TKey>(TKey key, int permits) =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => Minute(permits));

    private static FixedWindowRateLimiterOptions Minute(int permits) =>
        new() { PermitLimit = permits, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 };

    /// <summary>
    /// Whom to count when nobody is signed in, for a limit of the app's own. One visitor with IPv6 has a whole network of
    /// addresses, so the network counts as one.
    /// </summary>
    public static string AddressOf(HttpContext context)
    {
        if (context.Connection.RemoteIpAddress is not { } address) return "unknown";
        if (address.IsIPv4MappedToIPv6) return address.MapToIPv4().ToString();
        if (address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetworkV6) return address.ToString();
        var bytes = address.GetAddressBytes();
        bytes.AsSpan(8).Clear();
        return new System.Net.IPAddress(bytes).ToString();
    }

    /// <summary>Who asks: a person, a key without one, or an address.</summary>
    internal static string CallerOf(HttpContext context) =>
        context.User.FindFirstValue("sub") ?? context.User.AgentId() ?? AddressOf(context);

    private static RateLimitPartition<string> PerPerson(HttpContext context, int perMinute, int? atOnce = null)
    {
        var key = CallerOf(context);
        return atOnce is not { } most
            ? PerMinute(key, perMinute)
            : RateLimitPartition.Get(key, _ => new BothLimits(
                new ConcurrencyLimiter(new() { PermitLimit = most, QueueLimit = 0 }), new FixedWindowRateLimiter(Minute(perMinute))));
    }

    /// <summary>A chain of two limits, which are gone when the chain is. .NET's own leaves the timer of the window behind.</summary>
    internal sealed class BothLimits(params RateLimiter[] limits) : RateLimiter
    {
        private readonly RateLimiter _chain = CreateChained(limits);

        public override TimeSpan? IdleDuration => _chain.IdleDuration;

        public override RateLimiterStatistics? GetStatistics() => _chain.GetStatistics();

        protected override RateLimitLease AttemptAcquireCore(int permitCount) => _chain.AttemptAcquire(permitCount);

        protected override ValueTask<RateLimitLease> AcquireAsyncCore(int permitCount, CancellationToken cancellationToken) =>
            _chain.AcquireAsync(permitCount, cancellationToken);

        protected override void Dispose(bool disposing)
        {
            if (!disposing) return;
            _chain.Dispose();
            foreach (var limit in limits) limit.Dispose();
        }

        protected override ValueTask DisposeAsyncCore()
        {
            Dispose(true);
            return default;
        }
    }
}
