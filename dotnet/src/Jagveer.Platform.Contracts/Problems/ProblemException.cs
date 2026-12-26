namespace Jagveer.Platform.Contracts.Problems;

/// <summary>
/// A refusal the API answers as an RFC 9457 problem. <see cref="Code"/> is stable and clients branch on it. The message is
/// a sentence for the person. Derive a class only for a refusal that code catches or that several places throw.
/// </summary>
public class ProblemException(string code, int status, string title, string detail, Exception? inner = null)
    : Exception(detail, inner)
{
    /// <summary>Both <c>type</c> and <c>code</c> in the answer.</summary>
    public string Code { get; } = code;

    public int Status { get; } = status;

    public string Title { get; } = title;

    /// <summary>Pages of the account center to link: names from <see cref="AccountPages"/>.</summary>
    public IReadOnlyList<string> LinkKeys { get; init; } = [];

    /// <summary>Links that are known where the problem is thrown. They win over <see cref="LinkKeys"/>.</summary>
    public IReadOnlyDictionary<string, string> Links { get; init; } = new Dictionary<string, string>();

    /// <summary>More members of the problem, such as <c>limit</c> and <c>max</c>.</summary>
    public IReadOnlyDictionary<string, object?> Extensions { get; init; } = new Dictionary<string, object?>();

    /// <summary>Sent as <c>Retry-After</c>, in whole seconds.</summary>
    public TimeSpan? RetryAfter { get; init; }
}

/// <summary>
/// A rule of the product refused the request and clients don't branch on why: the code is the one of the status. This is
/// how handlers and entities answer 400, 403, 404 and 409. Any other exception is a fault and answers 500.
/// </summary>
public sealed class RuleException(int status, string? message = null)
    : ProblemException(ProblemCodes.ForStatus(status), status, ProblemCodes.Title(status), message ?? ProblemCodes.Detail(status));

/// <summary>The pages of the account center that a problem can link to.</summary>
public static class AccountPages
{
    public const string Account = "account";
    public const string Billing = "billing";
    public const string Usage = "usage";
    public const string Upgrade = "upgrade";
    public const string CreateTeam = "createTeam";
    public const string ManageWorkspace = "manageWorkspace";

    /// <summary>What moderators decided about the person's work, and where to disagree.</summary>
    public const string Decisions = "decisions";

    /// <summary>What every app may email the person about.</summary>
    public const string Email = "email";

    /// <summary>Where a person chooses their handle.</summary>
    public const string Welcome = "welcome";
}
