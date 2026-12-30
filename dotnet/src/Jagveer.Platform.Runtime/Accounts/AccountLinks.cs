using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>
/// The pages of the account center that the app links to. Each says which app the person comes from. The browser adds the
/// workspace and the way back.
/// </summary>
public sealed class AccountLinks(IOptions<AccountsOptions> accounts, AppInstance app)
{
    private static readonly Dictionary<string, string> Paths = new(StringComparer.Ordinal)
    {
        [AccountPages.Account] = "/",
        [AccountPages.Billing] = "/billing",
        [AccountPages.Usage] = "/usage",
        [AccountPages.Upgrade] = "/plans",
        [AccountPages.CreateTeam] = "/teams/new",
        [AccountPages.ManageWorkspace] = "/members",
        [AccountPages.Decisions] = "/decisions",
        [AccountPages.Email] = "/email",
        [AccountPages.Welcome] = "/welcome"
    };

    private readonly string _root = accounts.Value.Url.TrimEnd('/');

    /// <summary>For <c>GET /api/config</c>.</summary>
    public IReadOnlyDictionary<string, string> All => Paths.ToDictionary(path => path.Key, path => Find(path.Key)!);

    /// <summary>Where a person buys something that is sold on its own.</summary>
    public string Marketplace(string resource) =>
        $"{_root}/marketplace?product={Uri.EscapeDataString(app.Id)}&resource={Uri.EscapeDataString(resource)}";

    /// <summary>Where a person buys what they were quoted (<c>CommerceClient.QuoteAsync</c>), or leaves the tip.</summary>
    public string Buy(CommerceQuotedOffer offer) =>
        $"{Marketplace(offer.Resource)}&offer={Uri.EscapeDataString(offer.Id)}" +
        (offer.ArtifactType is { } type ? $"&artifact={Uri.EscapeDataString(type)}" : "");

    /// <summary>Where the seller of a resource has their application, sales and payouts.</summary>
    public string Selling(string resource) => Marketplace(resource) + "&view=sell";

    /// <summary>Where a person edits their profile, or one of a Team or agent they manage.</summary>
    public string Profile(string id) => $"{_root}/profiles/{Uri.EscapeDataString(id)}?product={Uri.EscapeDataString(app.Id)}";

    /// <summary>The address of one of <see cref="AccountPages"/>, or null.</summary>
    public string? Find(string page) =>
        Paths.TryGetValue(page, out var path) ? $"{_root}{path}?product={Uri.EscapeDataString(app.Id)}" : null;
}
