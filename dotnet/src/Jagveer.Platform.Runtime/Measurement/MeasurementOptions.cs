using System.Text.RegularExpressions;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Measurement;

/// <summary>
/// The <c>Analytics</c> section: Google Analytics 4 for an installation whose own website asks people whether they accept it. The
/// app loads nothing from Google. It counts a few of its actions for people who said yes on the website.
/// </summary>
internal sealed partial class MeasurementOptions
{
    public const string SectionName = "Analytics";

    public bool Enabled { get; init; }

    /// <summary>
    /// Where people choose, such as <c>https://example.com</c>. The app is on a subdomain of it. Leave it set after
    /// <see cref="Enabled"/> was turned off, so that people can still take their choice back.
    /// </summary>
    public string Website { get; init; } = "";

    /// <summary>The website's web stream, <c>G-...</c>.</summary>
    public string MeasurementId { get; init; } = "";

    /// <summary>A Measurement Protocol secret of that stream. The app starts without it, and then measures nothing.</summary>
    public string ApiSecret { get; init; } = "";

    public bool Ready => Enabled && Secret().IsMatch(ApiSecret);

    /// <summary>The menu with a link to the choice, while there is one to make.</summary>
    public InstanceNavigation AddChoice(InstanceNavigation menu)
    {
        // BrowserActions in @jagveerllc/platform/measurement knows by this link that the app measures.
        var url = Website + "/?privacy=analytics";
        return !Ready || menu.CustomLinks.Any(link => link.Url == url) ? menu
            : menu with { CustomLinks = [.. menu.CustomLinks, new NavigationLink("Analytics preferences", url)] };
    }

    [GeneratedRegex(@"\AG-[A-Z0-9]{10}\z")]
    internal static partial Regex Stream();

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{16,128}\z")]
    private static partial Regex Secret();
}

internal sealed class MeasurementOptionsValidator(AppInstance app) : IValidateOptions<MeasurementOptions>
{
    public ValidateOptionsResult Validate(string? name, MeasurementOptions options)
    {
        if (!options.Enabled && options.Website.Length == 0) return ValidateOptionsResult.Success;
        var failures = new List<string>();
        if (!Uri.TryCreate(options.Website, UriKind.Absolute, out var website) || website.Scheme != Uri.UriSchemeHttps ||
            website.GetLeftPart(UriPartial.Authority) != options.Website)
            failures.Add("Analytics:Website must be an https URL without a path, such as https://example.com.");
        // The browser sends the choice only between addresses of one site.
        else if (new Uri(app.PublicUrl) is not { Scheme: "https" } own || !own.Host.EndsWith("." + website.Host, StringComparison.Ordinal))
            failures.Add("App:PublicUrl must be an https URL on a subdomain of Analytics:Website.");
        if (options.Enabled && !MeasurementOptions.Stream().IsMatch(options.MeasurementId))
            failures.Add("Analytics:MeasurementId must be the ID of a web stream, such as G-ABC1234567.");
        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }
}
