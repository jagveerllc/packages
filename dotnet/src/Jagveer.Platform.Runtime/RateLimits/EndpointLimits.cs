using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Routing;

namespace Jagveer.Platform.Runtime.RateLimits;

/// <summary>What <c>Limit()</c> says about an endpoint.</summary>
internal sealed record EndpointLimit(string Name, Func<HttpContext, RateLimitPartition<string>> Partition)
{
    public RateLimitPartition<string> Of(HttpContext context)
    {
        var partition = Partition(context);
        return new($"{Name}:{partition.PartitionKey}", _ => partition.Factory(partition.PartitionKey));
    }
}

/// <summary>
/// The counts of every endpoint with a limit. In place of <c>UseRateLimiter()</c>, which never disposes its limiter: the
/// timer of that one keeps each stopped app in memory, and a test run starts hundreds.
/// </summary>
internal sealed class EndpointLimits : IDisposable
{
    private readonly PartitionedRateLimiter<HttpContext> _limiter =
        PartitionedRateLimiter.Create<HttpContext, string>(context => LimitOf(context)!.Of(context));

    public static EndpointLimit? LimitOf(HttpContext context) => context.GetEndpoint()?.Metadata.GetMetadata<EndpointLimit>();

    public RateLimitLease Take(HttpContext context)
    {
        var lease = _limiter.AttemptAcquire(context);
        if (lease.IsAcquired) return lease;
        using (lease) throw lease.Refusal();
    }

    public void Dispose() => _limiter.Dispose();
}

/// <summary>Counts a request to an endpoint with a limit until it is answered, once it is known who asks.</summary>
internal sealed class EndpointLimitMiddleware
{
    private readonly RequestDelegate _next;
    private readonly EndpointLimits _limits;

    /// <summary>At the start of the app, when every endpoint is there.</summary>
    /// <exception cref="InvalidOperationException">An endpoint has a limit that nothing applies.</exception>
    public EndpointLimitMiddleware(RequestDelegate next, EndpointLimits limits, EndpointDataSource endpoints)
    {
        var wrong = endpoints.Endpoints.Where(endpoint => endpoint.Metadata.GetMetadata<EnableRateLimitingAttribute>() is not null).ToList();
        if (wrong.Count > 0)
            throw new InvalidOperationException($"Use Limit() in place of RequireRateLimiting(), which nothing applies: {string.Join(", ", wrong)}.");
        (_next, _limits) = (next, limits);
    }

    public async Task InvokeAsync(HttpContext context)
    {
        using var lease = EndpointLimits.LimitOf(context) is null ? null : _limits.Take(context);
        await _next(context);
    }
}
