namespace Jagveer.Platform.Contracts.Problems;

/// <summary>The code, title and sentence of a problem that has none of its own, by status.</summary>
public static class ProblemCodes
{
    private static readonly Dictionary<int, (string Code, string Title, string Detail)> ByStatus = new()
    {
        [400] = ("invalid-request", "Invalid request", "The request isn't valid."),
        [401] = ("unauthorized", "Sign in required", "Sign in to do this."),
        [402] = ("payment-required", "Not included in this plan", "This workspace's plan doesn't include this."),
        [403] = ("forbidden", "Not allowed", "You aren't allowed to do this."),
        [404] = ("not-found", "Not found", "This doesn't exist, or you can't see it."),
        [405] = ("method-not-allowed", "Method not allowed", "This address doesn't take this method."),
        [408] = ("timeout", "Timeout", "The request took too long to arrive."),
        [409] = ("conflict", "Conflict", "This changed in the meantime. Reload and try again."),
        [410] = ("gone", "Gone", "This isn't available anymore."),
        [413] = ("too-large", "Too large", "This is larger than allowed."),
        [415] = ("unsupported-media-type", "Unsupported format", "This format isn't supported."),
        [422] = ("invalid-request", "Invalid request", "The request isn't valid."),
        [429] = ("rate-limited", "Too many requests", "That was too many requests. Wait a moment and try again."),
        [500] = ("internal-error", "Something went wrong", "Something went wrong on our side. Try again."),
        [502] = ("upstream-error", "A service failed", "A service this needs gave an error. Try again later."),
        [503] = ("unavailable", "Not available", "This isn't available right now. Try again in a minute."),
        [504] = ("timeout", "Timeout", "A service this needs took too long. Try again.")
    };

    public static string ForStatus(int status) => Find(status).Code;

    public static string Title(int status) => Find(status).Title;

    public static string Detail(int status) => Find(status).Detail;

    private static (string Code, string Title, string Detail) Find(int status) =>
        ByStatus.TryGetValue(status, out var found) ? found : ("error", "The request failed", "The request failed.");
}
