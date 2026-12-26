using System.Reflection;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace Jagveer.Platform.Runtime.Tools;

public static class ServerInfo
{
    /// <summary>
    /// What the app's MCP server says about itself to an assistant: the instance's name, the app's version and address, and its
    /// icon. For the app's <c>AddMcpServer()</c>, which leaves <c>ServerInfo</c> alone.
    /// </summary>
    /// <param name="name">The product's name, for an instance without <c>Instance:Name</c>.</param>
    public static IServiceCollection AddServerInfo(this IServiceCollection services, string name, InstanceConfiguration instance)
    {
        services.AddOptions<McpServerOptions>().Configure<AppInstance, IHostEnvironment>((options, app, host) =>
        {
            var assembly = Assembly.Load(new AssemblyName(host.ApplicationName));
            options.ServerInfo = new Implementation
            {
                Name = instance.Instance.ProductId,
                Title = instance.Instance.Name ?? name,
                Version = assembly.ProductVersion(),
                WebsiteUrl = app.PublicUrl,
                Icons = instance.Branding.Favicon is { } own ? [new() { Source = app.PublicUrl + own }] : [.. Icons(app.PublicUrl, assembly)]
            };
        });
        return services;
    }

    /// <summary>
    /// The product's own. Claude shows only an icon that comes with the answer, a PNG or JPEG of 64 to 128 pixels, and takes the first
    /// it can use. Since the 2026-07-28 version of the protocol every answer has all of this, so that one is small.
    /// </summary>
    private static IEnumerable<Icon> Icons(string url, Assembly assembly)
    {
        // The app's project embeds the file that tools/repos.py copies next to its MCP server.
        using var file = assembly.GetManifestResourceStream("mcp-icon.jpg");
        if (file is not null)
        {
            var bytes = new byte[file.Length];
            file.ReadExactly(bytes);
            yield return new() { Source = "data:image/jpeg;base64," + Convert.ToBase64String(bytes), MimeType = "image/jpeg", Sizes = ["96x96"] };
        }
        yield return new() { Source = url + "/icon-192.png", MimeType = "image/png", Sizes = ["192x192"] };
        yield return new() { Source = url + "/icon-512.png", MimeType = "image/png", Sizes = ["512x512"] };
    }

    /// <summary>The version in an app's assembly, without the commit after <c>+</c>.</summary>
    internal static string ProductVersion(this Assembly assembly) =>
        assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "0.0.0";
}
