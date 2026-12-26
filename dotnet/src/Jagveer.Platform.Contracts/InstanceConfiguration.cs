namespace Jagveer.Platform.Contracts;

// This is the public projection, never a serialized configuration section. Admission subjects,
// credentials, private resource maps and account-specific decisions have no place in it.
public sealed record InstanceIdentity(string Id, string ProductId, string? Name, string? Description,
    string? DefaultLocale, string[] SupportedLocales, string? TimeZone);
public sealed record InstanceBranding(string? Logo, string? Favicon, string? SocialImage, string? AccentColor,
    string? Theme, bool AllowUserTheme, string? FontFamily, string? Tagline);
public sealed record NavigationLink(string Label, string Url);
public sealed record InstanceNavigation(string? LandingPage, string[] Order, string[] Hidden,
    bool ShowWorkspaceSwitcher, bool ShowPoweredBy, NavigationLink[] CustomLinks);

public record InstanceConfiguration(InstanceIdentity Instance, InstanceBranding Branding,
    InstanceNavigation Navigation, IReadOnlyDictionary<string, string> Links,
    IReadOnlyDictionary<string, bool> Features)
{
    public int Version => 1;
}
