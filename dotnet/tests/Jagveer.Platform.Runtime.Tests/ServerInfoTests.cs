using Jagveer.Platform.Runtime.Tools;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using ModelContextProtocol;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;
using System.Text.Json;
using Xunit;

namespace Jagveer.Platform.Runtime.Tests;

public class ServerInfoTests
{
    [Fact]
    public async Task AnAssistantSeesTheProductsNameVersionAndIcon()
    {
        var info = await ReadAsync([]);
        Assert.Equal(("stories", "Stories", TestApp.Url), (info.Name, info.Title, info.WebsiteUrl));
        Assert.Matches(@"\A\d+\.\d+\.\d+", info.Version);
        Assert.Equal(["image/jpeg 96x96", "image/png 192x192", "image/png 512x512"], info.Icons!.Select(icon => $"{icon.MimeType} {icon.Sizes!.Single()}"));
        Assert.Equal([TestApp.Url + "/icon-192.png", TestApp.Url + "/icon-512.png"], info.Icons!.Skip(1).Select(icon => icon.Source));
        // Claude's limits: only an icon that is inside, up to 10 KB, and 16,000 characters for all of it.
        Assert.StartsWith("data:image/jpeg;base64,/9j/", info.Icons![0].Source);
        Assert.InRange(JsonSerializer.Serialize(info, McpJsonUtilities.DefaultOptions).Length, 1_000, 6_000);
    }

    [Fact]
    public async Task AnInstanceHasItsOwnNameAndIcon()
    {
        var info = await ReadAsync(new() { ["Instance:Id"] = "tales-east", ["Instance:Name"] = "Tales", ["Branding:Favicon"] = "/brand/icon.png" });
        Assert.Equal(("stories", "Tales"), (info.Name, info.Title));
        Assert.Equal([TestApp.Url + "/brand/icon.png"], info.Icons!.Select(icon => icon.Source));
    }

    private static async Task<Implementation> ReadAsync(Dictionary<string, string?> settings)
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        await using var app = await TestApp.StartAsync(settings: settings, services: services =>
            services.AddServerInfo("Stories", InstanceConfigurationReader.ReadProduct(configuration, "stories", [])).AddMcpServer());
        return app.Services.GetRequiredService<IOptions<McpServerOptions>>().Value.ServerInfo!;
    }
}
