using System.Text.RegularExpressions;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>What a part of the app costs and where a person buys it.</summary>
/// <param name="Url">
/// The page in the account center. It takes an order only from a person the app asked about in the last 15 minutes
/// (<see cref="Purchases.HasAsync"/>), so a visitor signs in to the app first.
/// </param>
/// <param name="Offers">Empty while sales are closed or Accounts can't say.</param>
public sealed record PartForSale(string Url, IReadOnlyList<CommerceOffer> Offers);

/// <summary>
/// What a deployment sells on its own in the account center's marketplace, next to its plans: <c>Commerce:Resources</c>
/// names the marketplace's resource for each part of the app that is for sale. Without it everything here is free. Ask
/// after the role, the workspace and the plan, because a purchase replaces none of them.
/// </summary>
public sealed partial class Purchases(
    CommerceClient commerce, AccountLinks links, IReadOnlyDictionary<string, string> resources, TimeProvider clock, ILogger<Purchases> logger)
{
    private static readonly TimeSpan AskAgain = TimeSpan.FromMinutes(1);

    private static readonly TimeSpan KeepWhileOffline = TimeSpan.FromMinutes(5);
    private readonly SemaphoreSlim _refresh = new(1, 1);
    private volatile Prices? _known;

    /// <summary>Whether anything is for sale.</summary>
    public bool Any => resources.Count > 0;

    /// <summary>Whether this part is for sale, whoever asks.</summary>
    public bool Sells(string part) => resources.ContainsKey(part);

    /// <summary>The parts that somebody has who bought this resource. It can be more than one, such as with a pass.</summary>
    public IEnumerable<string> PartsOf(string resource) => resources.Where(part => part.Value == resource).Select(part => part.Key);

    /// <summary>
    /// What to show someone who hasn't bought this part. Null when it isn't for sale. Prices refresh each minute.
    /// While Accounts is down, they can be five minutes old. Accounts refuses an order for a price that changed.
    /// </summary>
    public async Task<PartForSale?> FindAsync(string part, CancellationToken ct) =>
        resources.TryGetValue(part, out var resource)
            ? new(links.Marketplace(resource), [.. (await ReadOffersAsync(ct)).Where(offer => offer.Resource == resource)])
            : null;

    /// <summary>Whether the person may use this part: it isn't for sale, or they bought it and weren't refunded.</summary>
    /// <param name="accountSub">Null for someone who isn't signed in.</param>
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer, so don't let them in.</exception>
    public async Task<bool> HasAsync(string part, string? accountSub, CancellationToken ct) =>
        !resources.TryGetValue(part, out var resource) || accountSub is not null && await commerce.HasAccessAsync(resource, accountSub, ct);

    /// <exception cref="PurchaseRequiredException">They haven't bought it. The answer has the link.</exception>
    /// <exception cref="AccountsUnavailableException">Accounts didn't answer, so don't let them in.</exception>
    public async Task RequireAsync(string part, string? accountSub, CancellationToken ct)
    {
        if (!await HasAsync(part, accountSub, ct)) throw new PurchaseRequiredException(links.Marketplace(resources[part]));
    }

    private async Task<IReadOnlyList<CommerceOffer>> ReadOffersAsync(CancellationToken ct)
    {
        if (Current() is { } prices) return prices;
        await _refresh.WaitAsync(ct);
        try
        {
            if (Current() is { } ready) return ready;
            var now = clock.GetUtcNow();
            try
            {
                var offers = await commerce.ReadOffersAsync(ct);
                _known = new(offers, now + AskAgain, now + KeepWhileOffline);
            }
            catch (ProblemException exception)
            {
                var previous = _known;
                _known = previous is not null && now < previous.Until
                    ? previous with { RetryAt = now + AskAgain }
                    : new([], now + AskAgain, now + AskAgain);
                logger.LogWarning(exception, "Accounts didn't say what is for sale. Pages show {Count} earlier prices", _known.Offers.Count);
            }
            return _known.Offers;
        }
        finally
        {
            _refresh.Release();
        }

        IReadOnlyList<CommerceOffer>? Current()
        {
            var known = _known;
            var now = clock.GetUtcNow();
            return known is not null && now < known.RetryAt && now < known.Until ? known.Offers : null;
        }
    }

    private sealed record Prices(IReadOnlyList<CommerceOffer> Offers, DateTimeOffset RetryAt, DateTimeOffset Until);

    internal static Dictionary<string, string> Read(IConfiguration configuration, Func<string, bool> isPart)
    {
        var found = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in configuration.GetSection("Commerce:Resources").GetChildren())
        {
            // A name that nothing asks for would give away what the operator meant to sell.
            if (!isPart(entry.Key.ToLowerInvariant())) throw new InvalidOperationException($"Commerce:Resources:{entry.Key} isn't something this app can sell.");
            if (string.IsNullOrEmpty(entry.Value) && !entry.GetChildren().Any()) continue;
            found[entry.Key] = entry.Value is { } resource && Resource().IsMatch(resource) ? resource
                : throw new InvalidOperationException($"Commerce:Resources:{entry.Key} must be the resource's name in the marketplace.");
        }
        return found;
    }

    [GeneratedRegex(@"\A[a-z0-9][a-z0-9_-]{0,62}\z")]
    private static partial Regex Resource();
}

public static class PurchaseSetup
{
    /// <summary><see cref="Purchases"/>, for an app with parts that can be sold on their own.</summary>
    /// <param name="isPart">
    /// Whether the app asks for a part of this name, such as <c>assistant</c> or a game's ID. The name comes in lower case,
    /// however the setting writes it.
    /// </param>
    public static IServiceCollection AddPurchases(this IServiceCollection services, IConfiguration configuration, Func<string, bool> isPart)
    {
        var resources = Purchases.Read(configuration, isPart);
        return services.AddSingleton(provider => new Purchases(
            provider.GetRequiredService<CommerceClient>(), provider.GetRequiredService<AccountLinks>(), resources,
            provider.GetRequiredService<TimeProvider>(), provider.GetRequiredService<ILogger<Purchases>>()));
    }
}
