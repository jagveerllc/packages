using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;

namespace Jagveer.Platform.Runtime;

/// <summary>What a deployment of an app may be called. Apps check it at startup, Accounts in its catalog.</summary>
public static partial class InstanceNames
{
    // These names are used by realm clients, installation resources and catalog entries.
    private static readonly HashSet<string> Reserved = new(StringComparer.Ordinal)
    {
        "account", "account-center", "account-console", "accounts", "accounts-api", "accounts-admin",
        "admin-cli", "admin-permissions", "keycloak", "realm", "smtp-from", "broker", "realm-management",
        "security-admin-console", "master", "identity", "all-apps", "credit", "on-demand", "constructor",
        "prototype", "web", "api", "configure-identity", "configure-admin", "check-clients"
    };

    [GeneratedRegex(@"\A[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?\z")]
    private static partial Regex ValidPattern();

    /// <summary>The deployment's name: <c>Instance:Id</c>, or the product's own.</summary>
    public static string Read(IConfiguration configuration, string productId) =>
        configuration["Instance:Id"] is not { } id ? productId
        : IsValid(id, productId) ? id
        : throw new InvalidOperationException("Invalid instance configuration at Instance:Id.");

    public static bool IsValid(string id, string productId) =>
        ValidPattern().IsMatch(id) && !Reserved.Contains(id) &&
        !id.EndsWith("-service", StringComparison.Ordinal) &&
        !id.EndsWith("-post-logout", StringComparison.Ordinal) && !id.Contains("--", StringComparison.Ordinal) &&
        (id == productId || id is not ("arxtic" or "ayrport" or "biostox" or "caxadia" or "chaox" or "xygnal"));
}
