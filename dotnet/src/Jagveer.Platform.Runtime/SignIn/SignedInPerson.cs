using System.Security.Claims;
using Jagveer.Platform.Runtime.Workspaces;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>Who an access token is about, as they are in Accounts now.</summary>
/// <param name="Sub">Their ID in Accounts and in every app. Everything else can change.</param>
public sealed record SignedInPerson(string Sub, string? Name, string? Email, bool EmailVerified, string? Picture)
{
    internal static SignedInPerson? Find(ClaimsPrincipal user)
    {
        return Text("sub", 255) is { } sub
            ? new(sub, Text("name", 200), Text("email", 320), Text("email_verified", 5) is "true", Text("picture", 2048))
            : null;

        string? Text(string claim, int max) =>
            user.FindFirst(claim)?.Value.Trim() is { Length: > 0 } value && value.Length <= max ? value : null;
    }
}

/// <summary>Every workspace the person has, from their token or from Accounts itself.</summary>
/// <param name="Hash">Of the list, to tell whether anything changed.</param>
/// <param name="IssuedAt">
/// When the token was made, or Accounts was asked, in whole seconds. An older list than the stored one changes nothing, and
/// one of the same second counts.
/// </param>
public sealed record SignedInWorkspaces(IReadOnlyList<ClaimedWorkspace> Entries, string Hash, DateTimeOffset IssuedAt);

/// <summary>
/// Keeps the app's own rows about people and their workspaces in step with Accounts. <c>UseAccounts()</c> calls it before
/// every endpoint that needs sign-in. An app that asks Accounts itself on each request doesn't have one.
/// </summary>
public interface ISignInStore
{
    /// <summary>Creates or updates the person, and their workspaces when there are any news.</summary>
    /// <param name="person">
    /// What is null isn't known, so keep what is stored. For someone who connected an assistant before they ever opened the app,
    /// that is everything but <see cref="SignedInPerson.Sub"/>. Their first visit brings the rest.
    /// </param>
    /// <param name="workspaces">
    /// Null when this server stored the same ones a moment ago, or when the claim can't be read. Then they stay as they are.
    /// </param>
    Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct);

    /// <summary>
    /// Updates only the workspaces, for <see cref="WorkspaceRefresh"/>: someone's API key is used, or a job works for them.
    /// So a key stops working where its person was removed.
    /// </summary>
    Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct);
}
