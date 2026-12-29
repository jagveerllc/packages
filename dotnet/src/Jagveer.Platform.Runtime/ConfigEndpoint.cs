using System.Reflection;
using System.Text.RegularExpressions;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.BugReports;
using Jagveer.Platform.Runtime.Measurement;
using Jagveer.Platform.Runtime.SignIn;
using Jagveer.Platform.Runtime.Tools;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime;

public static class ConfigEndpoint
{
    /// <summary>
    /// <c>GET /api/config</c>, which the web app reads before anything else: the app and its version, where people sign in,
    /// the account center's pages, the instance's presentation, and the app's own settings. Anyone can read all of it.
    /// <c>loadConfig()</c> of <c>@jagveerllc/platform/config</c> is the other side.
    /// Also <c>GET /api/manifest.webmanifest</c>, with which a browser can install the web app under the instance's name.
    /// The app's <c>index.html</c> has <c>&lt;link rel="manifest" href="/api/manifest.webmanifest" /&gt;</c>, and the app serves
    /// <c>icon-192.png</c>, <c>icon-512.png</c> and <c>icon-maskable.png</c>.
    /// And <c>GET /api/workspaces/{slug}/address</c>, which <c>workspaceGuard</c> asks about an address it doesn't know, and
    /// <c>POST /api/bug-reports</c>, to which "Report a bug" in the person's menu sends. With <c>Analytics:Website</c> also
    /// <c>POST /api/measurement/consent</c>, to which that website sends what a person chose.
    /// </summary>
    /// <param name="name">The product's name, for an instance without <c>Instance:Name</c>.</param>
    /// <param name="settings">The app's own settings, read on each request. No secrets, and nothing about one person.</param>
    /// <param name="shareTo">
    /// The page of the web app, such as <c>/capture</c>, that takes what people share with the installed app from another one, as
    /// <c>?title=</c>, <c>text=</c> and <c>url=</c>. Anyone can make such a link, so the page only fills in a form.
    /// </param>
    public static void MapConfig(this IEndpointRouteBuilder endpoints, string name, InstanceConfiguration instance,
        Func<IServiceProvider, object>? settings = null, string? shareTo = null)
    {
        var services = endpoints.ServiceProvider;
        var signIn = new { authority = services.GetRequiredService<IOptions<AccountsOptions>>().Value.Issuer, clientId = services.GetRequiredService<AppInstance>().Id };
        var app = new { name = instance.Instance.Name ?? name, version = Version(services.GetRequiredService<IHostEnvironment>()) };
        var account = services.GetRequiredService<AccountLinks>().All;
        var measurement = services.GetRequiredService<IOptions<MeasurementOptions>>().Value;
        var customization = instance with
        {
            Links = instance.Links.ToDictionary(link => link.Key, link => link.Value.Replace("{ref}", GitRef(app.version))),
            Navigation = measurement.AddChoice(instance.Navigation)
        };
        endpoints.MapGet("/api/config", async (HttpContext context, BugReportAddress bugReports) => new
        {
            app, signIn, account, customization, bugReports = await bugReports.IsSetAsync(context.RequestAborted),
            textOnlyBugReports = bugReports.TextOnly, supportAnswersBugReports = bugReports.InSupport,
            settings = settings?.Invoke(context.RequestServices) ?? new { }
        }).AllowAnonymous();
        endpoints.MapBugReports(app.version);
        endpoints.MapMeasurement(measurement);
        var manifest = new Dictionary<string, object>
        {
            ["name"] = app.name, ["short_name"] = app.name, ["start_url"] = "/", ["display"] = "standalone",
            ["background_color"] = Background, ["theme_color"] = Background,
            // The product's, which its web app serves, unless the instance has its own.
            ["icons"] = instance.Branding.Favicon is { } own
                ? [new { src = own, sizes = "any" }]
                : new object[]
                {
                    new { src = "/icon-192.png", sizes = "192x192", type = "image/png" },
                    new { src = "/icon-512.png", sizes = "512x512", type = "image/png" },
                    new { src = "/icon-maskable.png", sizes = "512x512", type = "image/png", purpose = "maskable" }
                }
        };
        if (shareTo is not null)
            manifest["share_target"] = new { action = shareTo, method = "GET", @params = new { title = "title", text = "text", url = "url" } };
        endpoints.MapGet("/api/manifest.webmanifest", () => Results.Json(manifest, contentType: "application/manifest+json")).AllowAnonymous();
        // UseAccounts() has put the present address in place of a former one.
        endpoints.MapGet("/api/workspaces/{slug}/address", (string slug, HttpContext context, AppInstance here) =>
            context.Features.Get<WorkspacesInToken>()?.Json is { } json && WorkspaceClaims.Parse(json, here.Id).Entries is { } mine &&
            mine.Any(workspace => workspace.Slug == slug)
                ? Results.Ok(new { slug })
                : Results.NotFound()).RequireAuthorization();
    }

    /// <summary>The dark theme's, as in the app's <c>index.html</c>.</summary>
    private const string Background = "#080b11";

    /// <summary>
    /// What Git calls the source of a version: the tag of a release, the commit in the version of a build between releases
    /// (<c>0.0.0-main.sha-1a2b3c4</c>), or <c>main</c> for a build that nobody gave a version.
    /// </summary>
    internal static string GitRef(string version) =>
        Regex.Match(version, @"\.sha-([0-9a-f]{7,40})\z") is { Success: true } build ? build.Groups[1].Value
        : version.EndsWith("-dev", StringComparison.Ordinal) ? "main" : "v" + version;

    /// <summary>The version in the app's own assembly.</summary>
    private static string Version(IHostEnvironment environment) =>
        Assembly.Load(new AssemblyName(environment.ApplicationName)).ProductVersion();
}
