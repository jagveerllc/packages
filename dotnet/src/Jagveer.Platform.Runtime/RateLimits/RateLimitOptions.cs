using Jagveer.Platform.Runtime.Downloads;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.RateLimits;

/// <summary>
/// The <c>RateLimits</c> section: requests a minute, and what one visitor downloads, counted by each server on its own. They
/// stop floods and runaway scripts. What a plan allows is counted elsewhere.
/// </summary>
public sealed class RateLimitOptions
{
    public const string SectionName = "RateLimits";

    /// <summary>
    /// From one address with a key or an assistant's token, before it is looked up. Many people can share an address.
    /// </summary>
    public int Address { get; set; } = 600;

    /// <summary>By one API key or connected assistant. All of a person's together may do twice as many.</summary>
    public int Agent { get; set; } = 60;

    /// <summary>By one person, of things people rarely do and that cost something: <c>LimitSensitive()</c>.</summary>
    public int Sensitive { get; set; } = 20;

    /// <summary>
    /// By one visitor at once, in MiB, of the files of a workspace whose plan has no download limit, and as much again over 15 days
    /// (<see cref="Downloads.VisitorShares"/>). Null is no end.
    /// </summary>
    public int? VisitorDownloadsMb { get; set; }
}

internal sealed class RateLimitOptionsValidator : IValidateOptions<RateLimitOptions>
{
    private const int Most = 1_000_000;

    public ValidateOptionsResult Validate(string? name, RateLimitOptions options)
    {
        if (options is not { Address: > 0 and <= Most, Agent: > 0 and <= Most, Sensitive: > 0 and <= Most })
            return ValidateOptionsResult.Fail("RateLimits:Address, RateLimits:Agent and RateLimits:Sensitive must be between 1 and 1,000,000.");
        return options.VisitorDownloadsMb is < VisitorShares.LeastMb or > VisitorShares.MostMb
            ? ValidateOptionsResult.Fail(
                $"RateLimits:VisitorDownloadsMb must be between {VisitorShares.LeastMb} and {VisitorShares.MostMb}, or not set.")
            : ValidateOptionsResult.Success;
    }
}
