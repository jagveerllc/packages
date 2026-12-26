using System.Threading.RateLimiting;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.RateLimits;

/// <summary>
/// Counts requests with a key or an assistant's token by address before the token is looked up, so that guessing one
/// doesn't keep the database or Accounts busy.
/// </summary>
internal sealed class AddressLimit(RequestDelegate next, IOptions<SignInOptions> tokens, AgentLimits limits)
{
    public async Task InvokeAsync(HttpContext context)
    {
        if (tokens.Value.Find(BearerChallenge.TokenOf(context.Request)) is not null ||
            context.GetEndpoint()?.Metadata.GetMetadata<AgentAccess>() is { People: false })
        {
            limits.TakeAddress(RateLimitSetup.AddressOf(context));
        }
        await next(context);
    }
}

/// <summary>
/// Counts the requests of each address, of each key and connected assistant, and of all that act for the same person.
/// A service, because nothing disposes a middleware, and the timers of its limiters would outlive the app.
/// </summary>
internal sealed class AgentLimits : IDisposable
{
    private readonly PartitionedRateLimiter<string> _addresses;
    private readonly PartitionedRateLimiter<string> _agents;
    private readonly PartitionedRateLimiter<string> _people;

    public AgentLimits(IOptions<RateLimitOptions> options)
    {
        var (addressPermits, permits) = (options.Value.Address, options.Value.Agent);
        _addresses = PartitionedRateLimiter.Create<string, string>(address => RateLimitSetup.PerMinute(address, addressPermits));
        _agents = PartitionedRateLimiter.Create<string, string>(agent => RateLimitSetup.PerMinute(agent, permits));
        _people = PartitionedRateLimiter.Create<string, string>(person => RateLimitSetup.PerMinute(person, 2 * permits));
    }

    public void TakeAddress(string address) => Take(_addresses, address);

    public void Take(string agent, string? person)
    {
        Take(_agents, agent);
        if (person is not null) Take(_people, person);
    }

    private static void Take(PartitionedRateLimiter<string> limiter, string key)
    {
        using var lease = limiter.AttemptAcquire(key);
        if (!lease.IsAcquired) throw lease.Refusal();
    }

    public void Dispose()
    {
        _addresses.Dispose();
        _agents.Dispose();
        _people.Dispose();
    }
}
