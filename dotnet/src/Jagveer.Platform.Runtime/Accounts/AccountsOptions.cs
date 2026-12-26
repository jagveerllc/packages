using System.Net;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>
/// The <c>Accounts</c> section: where this deployment's Accounts is. An app signs people in there and asks it about
/// workspaces, plans and usage, so every deployment has one.
/// </summary>
public sealed class AccountsOptions
{
    public const string SectionName = "Accounts";

    /// <summary>The account center, as people open it: <c>https://account.example.org</c>.</summary>
    public string Url { get; set; } = "";

    /// <summary>The service API, as this server reaches it, such as <c>http://accounts-api:8080</c>. It isn't public.</summary>
    public string ApiUrl { get; set; } = "";

    /// <summary>Who signs the access tokens, as people's browsers reach it: <c>https://login.example.org/realms/example</c>.</summary>
    public string Issuer { get; set; } = "";

    /// <summary>
    /// Where this server reads the issuer's metadata, when it can't use the issuer's own address: in Compose, where the
    /// issuer is on <c>localhost</c>.
    /// </summary>
    public string? MetadataAddress { get; set; }

    /// <summary>The secret of the app's service client, <c>&lt;instance&gt;-service</c>.</summary>
    public string ClientSecret { get; set; } = "";

    internal string Metadata => string.IsNullOrWhiteSpace(MetadataAddress)
        ? Issuer.TrimEnd('/') + "/.well-known/openid-configuration"
        : MetadataAddress;

    /// <summary>An issuer on this computer, for development and tests. Only then http is accepted.</summary>
    internal bool IsLocal => Uri.TryCreate(Issuer, UriKind.Absolute, out var url) &&
        (url.IsLoopback || url.Host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase));
}

internal sealed class AccountsOptionsValidator : IValidateOptions<AccountsOptions>
{
    public ValidateOptionsResult Validate(string? name, AccountsOptions options)
    {
        var failures = new List<string>();
        var scheme = options.IsLocal ? "an http or https" : "an https";
        if (!IsUrl(options.Issuer, options.IsLocal)) failures.Add($"Accounts:Issuer must be {scheme} URL.");
        if (!IsUrl(options.Url, options.IsLocal) || new Uri(options.Url) is not { AbsolutePath: "/", Query: "" })
            failures.Add($"Accounts:Url must be {scheme} URL without a path.");
        if (!IsUrl(options.ApiUrl, true)) failures.Add("Accounts:ApiUrl must be an http or https URL.");
        if (!string.IsNullOrWhiteSpace(options.MetadataAddress) && !IsUrl(options.MetadataAddress, options.IsLocal))
            failures.Add($"Accounts:MetadataAddress must be {scheme} URL.");
        if (string.IsNullOrWhiteSpace(options.ClientSecret)) failures.Add("Accounts:ClientSecret is required.");
        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }

    private static bool IsUrl(string? value, bool http) =>
        Uri.TryCreate(value, UriKind.Absolute, out var url) && url is { UserInfo: "", Fragment: "" } &&
        (url.Scheme == Uri.UriSchemeHttps || http && url.Scheme == Uri.UriSchemeHttp);
}

/// <summary>This deployment of an app.</summary>
/// <param name="Id">
/// Its name in Accounts, <c>Instance:Id</c> or the product's own. The browser signs in as this client and the server is
/// <c>&lt;id&gt;-service</c>.
/// </param>
/// <param name="PublicUrl">Where people open it: <c>App:PublicUrl</c>, without a trailing slash.</param>
public sealed record AppInstance(string Id, string PublicUrl)
{
    public string ServiceClient => Id + "-service";
}
