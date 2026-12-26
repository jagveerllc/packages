using System.Text.RegularExpressions;
using Jagveer.Platform.Contracts;
using Microsoft.Extensions.Configuration;

namespace Jagveer.Platform.Runtime;

/// <summary>Read once at startup. The host owns product options and provides its capability inventory.</summary>
public static class InstanceConfigurationReader
{
    private const string Route = @"\A[a-z][a-zA-Z0-9_-]{0,63}\z";
    private const string Locale = @"\A[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8}){0,4}\z";
    private const string EmailLink = @"\Amailto:[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\z";
    private static readonly string[] LinkKeys =
        ["home", "about", "contact", "support", "documentation", "terms", "privacy", "communityGuidelines", "source"];

    public static InstanceConfiguration ReadProduct(IConfiguration config, string productId, params string[] featureKeys)
    {
        CheckKeys(config.GetSection("Features"), featureKeys);
        // Everything is on until an operator says otherwise, except push: its texts go through the services of other companies.
        var features = featureKeys.ToDictionary(key => key, key => config.GetValue($"Features:{key}", key != "push"));
        return Project(config, InstanceNames.Read(config, productId), productId, features);
    }

    public static InstanceConfiguration ReadAccounts(IConfiguration config)
    {
        if (config["Instance:Id"] is { } id && id != "accounts") throw Invalid("Instance:Id");
        var features = new Dictionary<string, bool> { ["connectors"] = config.GetValue("Connectors:Enabled", false) };
        return Project(config, "accounts", "accounts", features);
    }

    private static InstanceConfiguration Project(IConfiguration config, string id, string product,
        IReadOnlyDictionary<string, bool> features)
    {
        var locales = List(config, "Instance:SupportedLocales", Locale);
        var locale = Text(config, "Instance:DefaultLocale", 44);
        if (locale != null && (!Regex.IsMatch(locale, Locale) ||
            locales.Length > 0 && !locales.Contains(locale, StringComparer.OrdinalIgnoreCase)))
            throw Invalid("Instance:DefaultLocale");
        var zone = Text(config, "Instance:TimeZone", 80);
        if (zone != null && !TimeZoneInfo.TryFindSystemTimeZoneById(zone, out _)) throw Invalid("Instance:TimeZone");
        var instance = new InstanceIdentity(id, product, Text(config, "Instance:Name", 100),
            Text(config, "Instance:Description", 512), locale, locales, zone);

        CheckKeys(config.GetSection("Branding"), ["logo", "favicon", "socialImage", "accentColor",
            "theme", "allowUserTheme", "fontFamily", "tagline"]);
        var color = config["Branding:AccentColor"];
        if (color != null && !Regex.IsMatch(color, @"\A#[a-fA-F0-9]{6}\z")) throw Invalid("Branding:AccentColor");
        var theme = config["Branding:Theme"];
        if (theme is not (null or "dark" or "light" or "system")) throw Invalid("Branding:Theme");
        var font = config["Branding:FontFamily"];
        if (font is not (null or "system" or "sans" or "serif" or "mono")) throw Invalid("Branding:FontFamily");
        var branding = new InstanceBranding(Asset("Logo"), Asset("Favicon"), Asset("SocialImage"), color, theme,
            config.GetValue("Branding:AllowUserTheme", true), font, Text(config, "Branding:Tagline", 160));

        CheckKeys(config.GetSection("Navigation"), ["landingPage", "order", "hidden",
            "showWorkspaceSwitcher", "showPoweredBy", "customLinks"]);
        var order = List(config, "Navigation:Order", Route);
        var hidden = List(config, "Navigation:Hidden", Route);
        var landing = config["Navigation:LandingPage"];
        if (landing != null && (!Regex.IsMatch(landing, Route) || hidden.Contains(landing)))
            throw Invalid("Navigation:LandingPage");
        var custom = config.GetSection("Navigation:CustomLinks").GetChildren().Select(item =>
        {
            CheckKeys(item, ["label", "url"]);
            return new NavigationLink(Text(item, "Label", 80) ?? throw Invalid(item.Path), Link(item["Url"], item.Path));
        }).ToArray();
        if (custom.Length > 32) throw Invalid("Navigation:CustomLinks");
        var navigation = new InstanceNavigation(landing, order, hidden,
            config.GetValue("Navigation:ShowWorkspaceSwitcher", true), config.GetValue("Navigation:ShowPoweredBy", true), custom);

        CheckKeys(config.GetSection("Links"), LinkKeys);
        // An app's own appsettings.json says where its source is, so an operator needs a word for no link.
        var links = LinkKeys.Where(k => config[$"Links:{k}"] is { } url && (k != "source" || url != "none"))
            .ToDictionary(k => k, k => Link(config[$"Links:{k}"], $"Links:{k}"));
        return new(instance, branding, navigation, links, features);

        string? Asset(string key) => config[$"Branding:{key}"] is { } value
            ? LocalPath(value) && !value.EndsWith('/') ? value : throw Invalid($"Branding:{key}")
            : null;
    }

    private static void CheckKeys(IConfigurationSection section, string[] keys)
    {
        if (!string.IsNullOrEmpty(section.Value)) throw Invalid(section.Path);
        foreach (var child in section.GetChildren())
            if (!keys.Contains(child.Key, StringComparer.OrdinalIgnoreCase)) throw Invalid(child.Path);
    }

    private static string[] List(IConfiguration config, string key, string pattern)
    {
        var section = config.GetSection(key);
        var items = section.GetChildren().Select(item => item.Value ?? "").ToArray();
        if (!string.IsNullOrEmpty(section.Value) || items.Length > 128 || items.Any(s => !Regex.IsMatch(s, pattern)) ||
            items.Distinct(StringComparer.OrdinalIgnoreCase).Count() != items.Length)
            throw Invalid(key);
        return items;
    }

    private static string? Text(IConfiguration config, string key, int max)
    {
        var text = config[key];
        if (text != null && (string.IsNullOrWhiteSpace(text) || text.Length > max || text.Any(char.IsControl) ||
            text.IndexOfAny(['<', '>']) >= 0))
            throw Invalid(key);
        return text;
    }

    // The browser drops what these rules refuse (customization.ts in @jagveerllc/platform/config). The shared list of good
    // and bad values is contracts/instance-urls.json: change both sides and the list together.
    private static bool LocalPath(string value) => value.Length <= 1024 &&
        Regex.IsMatch(value, @"\A/(?:[a-zA-Z0-9._~-]+/)*[a-zA-Z0-9._~-]*\z") &&
        !value.Split('/').Any(part => part is "." or "..");

    private static string Link(string? value, string key)
    {
        if (value is { Length: <= 2048 } && (LocalPath(value) || Regex.IsMatch(value, EmailLink) ||
            value.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && !value.Any(char.IsWhiteSpace) &&
            !value.Any(char.IsControl) && value.IndexOfAny(['\\', '<', '>', '"']) < 0 &&
            Uri.TryCreate(value, UriKind.Absolute, out var url) && url.Host.Length != 0 && url.UserInfo.Length == 0))
            return value;
        throw Invalid(key);
    }

    private static InvalidOperationException Invalid(string key) =>
        new($"Invalid instance configuration at {key}.");
}
