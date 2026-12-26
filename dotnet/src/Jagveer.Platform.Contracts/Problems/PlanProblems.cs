using System.Globalization;

namespace Jagveer.Platform.Contracts.Problems;

/// <summary>402 <c>limit-reached</c>: one more would pass a limit of the workspace's plan.</summary>
public sealed class LimitReachedException : ProblemException
{
    /// <param name="limit">The plan's key for the limit.</param>
    /// <param name="max">What the plan allows.</param>
    /// <param name="detail">The product's own sentence, such as "This plan includes 3 projects."</param>
    public LimitReachedException(string limit, int max, string? detail = null)
        : base("limit-reached", 402, "Limit reached", detail ?? $"This workspace has reached its limit of {max}.")
    {
        Limit = limit;
        Max = max;
        LinkKeys = [AccountPages.Upgrade];
        Extensions = new Dictionary<string, object?> { ["limit"] = limit, ["max"] = max };
    }

    public string Limit { get; }

    public int Max { get; }
}

/// <summary>
/// 429 <c>download-limit</c>: this month's downloads of a workspace's files have reached what its plan includes. Whoever asks is often
/// a visitor who has nothing to do with the workspace, so it says when they can come back and not how to pay.
/// </summary>
public sealed class DownloadLimitException : ProblemException
{
    public DownloadLimitException(DateTimeOffset again, DateTimeOffset now)
        : base("download-limit", 429, "Download limit reached",
            $"This workspace's files were downloaded as often as its plan includes in a month. Downloads start again on {again.UtcDateTime.ToString("MMMM d", CultureInfo.InvariantCulture)}.")
    {
        RetryAfter = again - now;
        Extensions = new Dictionary<string, object?> { ["availableAt"] = again };
    }
}

/// <summary>402 <c>feature-not-included</c>: the workspace's plan doesn't have the feature.</summary>
public sealed class FeatureNotIncludedException : ProblemException
{
    public FeatureNotIncludedException(string feature, string? detail = null)
        : base("feature-not-included", 402, "Not included in this plan", detail ?? "This workspace's plan doesn't include this.")
    {
        Feature = feature;
        LinkKeys = [AccountPages.Upgrade];
        Extensions = new Dictionary<string, object?> { ["feature"] = feature };
    }

    public string Feature { get; }
}

/// <summary>404 <c>feature-disabled</c>: whoever runs this installation switched the feature off, for every plan.</summary>
public sealed class FeatureDisabledException : ProblemException
{
    public FeatureDisabledException(string feature)
        : base("feature-disabled", 404, "Not available here", "This is turned off on this server.")
    {
        Feature = feature;
        Extensions = new Dictionary<string, object?> { ["feature"] = feature };
    }

    public string Feature { get; }
}

/// <summary>403 <c>product-not-included</c>: the workspace doesn't have this app.</summary>
public sealed class ProductNotIncludedException : ProblemException
{
    public ProductNotIncludedException()
        : base("product-not-included", 403, "Not included", "This workspace doesn't include this app.") =>
        LinkKeys = [AccountPages.Upgrade];
}

/// <summary>402 <c>usage-limit</c>: the workspace has used what it had, and paying for more is off or at its limit.</summary>
public sealed class UsageLimitException : ProblemException
{
    public UsageLimitException(string? detail = null, IReadOnlyDictionary<string, string>? links = null)
        : base("usage-limit", 402, "Usage limit reached", string.IsNullOrWhiteSpace(detail)
            ? "This workspace has used all of its usage. An Owner or Admin can add more."
            : detail)
    {
        LinkKeys = [AccountPages.Usage, AccountPages.Upgrade];
        if (links is not null) Links = links;
    }
}

/// <summary>503 <c>usage-unavailable</c>: Accounts didn't say whether there is usage left, so nothing was started.</summary>
public sealed class UsageUnavailableException(Exception? inner = null) : ProblemException(
    "usage-unavailable", 503, "Usage can't be checked",
    "Usage can't be checked right now, so nothing was started. Try again in a minute.", inner);

/// <summary>403 <c>usage-forbidden</c>: this member can't use what is charged, a Viewer for example.</summary>
public sealed class UsageForbiddenException(string? detail = null) : ProblemException(
    "usage-forbidden", 403, "Not allowed",
    string.IsNullOrWhiteSpace(detail) ? "Your role in this workspace can't use this." : detail);

/// <summary>502 <c>usage-rejected</c>: Accounts doesn't know the meter, or another mistake in the setup. Trying again doesn't help.</summary>
public sealed class UsageRejectedException(string reason, Exception? inner = null) : ProblemException(
    "usage-rejected", 502, "Usage was refused",
    "The usage service refused this. An administrator needs to look at the logs.", inner)
{
    /// <summary>The code Accounts gave, for the log.</summary>
    public string Reason { get; } = reason;
}
