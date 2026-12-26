namespace Jagveer.Platform.Contracts.Problems;

/// <summary>403 <c>account-deleted</c>: the person deleted their account. Their token may live a few minutes longer.</summary>
public sealed class AccountDeletedException() : ProblemException(
    "account-deleted", 403, "Account deleted", "This account was deleted.");

/// <summary>403 <c>account-not-ready</c>: the token names no workspaces yet.</summary>
public sealed class AccountNotReadyException : ProblemException
{
    public AccountNotReadyException()
        : base("account-not-ready", 403, "Your account isn't ready yet",
            "Your account is still being set up. Try again in a moment.") =>
        LinkKeys = [AccountPages.Account];
}

/// <summary>503 <c>accounts-unavailable</c>: Accounts didn't answer, and this can't be decided without it.</summary>
public sealed class AccountsUnavailableException(Exception? inner = null) : ProblemException(
    "accounts-unavailable", 503, "Accounts isn't available",
    "Your account can't be checked right now. Try again in a minute.", inner);

/// <summary>402 <c>purchase-required</c>: this is sold on its own, and the person hasn't bought it.</summary>
public sealed class PurchaseRequiredException : ProblemException
{
    /// <param name="link">Where to buy it.</param>
    public PurchaseRequiredException(string link)
        : base("purchase-required", 402, "Purchase required", "This is sold separately. Buy it to continue.") =>
        Links = new Dictionary<string, string> { [AccountPages.Upgrade] = link };
}

/// <summary>
/// 403 <c>connection-needs-sign-in</c>: the app's copy of the person's workspace is an older one, or it has none because they
/// never opened the app. The connection is fine, so this isn't a 401: the assistant would drop it.
/// </summary>
public sealed class ConnectionNeedsSignInException(string app) : ProblemException(
    "connection-needs-sign-in", 403, $"Open {app} to continue",
    $"{app} doesn't know this workspace, or your role or plan in it, as it is now. Open {app} and sign in, then try again.");

/// <summary>403 <c>insufficient-scope</c>: an API key or a connected assistant isn't allowed to do this.</summary>
public sealed class InsufficientScopeException : ProblemException
{
    /// <param name="scope">What it would need, or null when only a person can do this.</param>
    public InsufficientScopeException(string? scope)
        : base("insufficient-scope", 403, "Not allowed",
            scope is null ? "Only a person can do this. Sign in to the app." : $"This needs a key or connection with the '{scope}' permission.") =>
        Extensions = new Dictionary<string, object?> { ["scope"] = scope };
}

/// <summary>429 <c>rate-limited</c>, with how long to wait.</summary>
public sealed class RateLimitedException : ProblemException
{
    public RateLimitedException(TimeSpan wait)
        : base("rate-limited", 429, ProblemCodes.Title(429), ProblemCodes.Detail(429))
    {
        RetryAfter = wait;
        Extensions = new Dictionary<string, object?> { ["retryAfter"] = (long)Math.Max(1, Math.Ceiling(wait.TotalSeconds)) };
    }
}

/// <summary>409 <c>handle-needed</c>: the person has to choose a handle before anything of theirs is public.</summary>
public sealed class HandleNeededException : ProblemException
{
    public HandleNeededException()
        : base("handle-needed", 409, "Choose your handle", "Choose a handle first. It's your name in every app.") =>
        LinkKeys = [AccountPages.Welcome];
}

/// <summary>403 <c>profile-hidden</c>: a moderator hid the profile, so nothing new of it becomes public.</summary>
public sealed class ProfileHiddenException : ProblemException
{
    public ProfileHiddenException()
        : base("profile-hidden", 403, "Your profile is hidden", "A moderator hid this profile, so it can't do anything public.") =>
        LinkKeys = [AccountPages.Decisions];
}

/// <summary>422 <c>scope-not-allowed</c>: the person's role or plan doesn't let a key of theirs do this.</summary>
public sealed class ScopeNotAllowedException : ProblemException
{
    public ScopeNotAllowedException(IReadOnlyList<string> allowed)
        : base("scope-not-allowed", 422, "Not allowed", $"In this workspace a key of yours can only have: {string.Join(", ", allowed)}.") =>
        Extensions = new Dictionary<string, object?> { ["allowed"] = allowed };
}

/// <summary>409 <c>too-many-api-keys</c>. The same for every plan.</summary>
public sealed class TooManyApiKeysException : ProblemException
{
    public TooManyApiKeysException(int max)
        : base("too-many-api-keys", 409, "Too many API keys", $"You have {max} keys in this workspace, the most one person can have. Revoke one first.") =>
        Extensions = new Dictionary<string, object?> { ["max"] = max };
}
