using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class ConfigurationTests
{
    private static ConfigurationManager Settings() => new()
    {
        ["Instance:Id"] = "stories-east",
        ["Instance:Name"] = "Stories East",
        ["Instance:DefaultLocale"] = "en-US",
        ["Instance:SupportedLocales:0"] = "en-US",
        ["Instance:SupportedLocales:1"] = "fr",
        ["Instance:TimeZone"] = "UTC",
        ["Branding:Logo"] = "/assets/brand.svg",
        ["Branding:AccentColor"] = "#286650",
        ["Branding:Theme"] = "system",
        ["Navigation:LandingPage"] = "explore",
        ["Navigation:Order:0"] = "explore",
        ["Navigation:CustomLinks:0:Label"] = "Support",
        ["Navigation:CustomLinks:0:Url"] = "https://help.example.org/",
        ["Links:Source"] = "https://source.example.org/archive",
        ["Features:processing"] = "false",
        ["Accounts:ClientSecret"] = "private-fixture",
        ["Instance:ApprovedSubjects:0"] = "private-fixture",
        ["Commerce:Resources:0"] = "private-fixture"
    };

    private static Contracts.InstanceConfiguration Read(IConfiguration config) =>
        InstanceConfigurationReader.ReadProduct(config, "ayrport",
            ["apiKeys", "connectors", "publishing", "discovery", "processing", "delivery", "publicAccess"]);

    [Fact]
    public void ProjectionMatchesTheV1BrowserFixtureAndIsolatedFromReload()
    {
        var config = Settings();
        var snapshot = Read(config);
        config["Instance:Id"] = "another-instance";
        var json = JsonSerializer.SerializeToNode(snapshot, JsonSerializerOptions.Web);
        var expected = JsonNode.Parse(File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/customization-v1.json")));
        Assert.True(JsonNode.DeepEquals(expected, json));
        Assert.False(snapshot.Enabled("unknown"));
        Assert.False(snapshot.Enabled("processing"));
        Assert.True(snapshot.Enabled("delivery"));
    }

    [Theory]
    [InlineData("assets", "Branding:Logo")]
    [InlineData("links", "Links:Home")]
    [InlineData("links", "Navigation:CustomLinks:0:Url")]
    public void AgreesWithTheBrowserOnAddresses(string list, string key)
    {
        var values = JsonNode.Parse(File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/instance-urls.json")))![list]!;
        foreach (var value in values["good"]!.AsArray())
        {
            var config = Settings();
            config[key] = value!.GetValue<string>();
            Assert.NotNull(Read(config));
        }
        foreach (var value in values["bad"]!.AsArray())
        {
            var config = Settings();
            config[key] = value!.GetValue<string>();
            Assert.Contains(key.Replace(":Url", ""), Assert.Throws<InvalidOperationException>(() => Read(config)).Message, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Fact]
    public void AgreesWithTheBrowserOnInstanceIds()
    {
        var ids = JsonNode.Parse(File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/instance-urls.json")))!["ids"]!;
        Assert.All(ids["good"]!.AsArray(), id => Assert.True(InstanceNames.IsValid(id!.GetValue<string>(), "ayrport")));
        Assert.All(ids["bad"]!.AsArray(), id => Assert.False(InstanceNames.IsValid(id!.GetValue<string>(), "ayrport")));
    }

    [Theory]
    [InlineData("Branding:Logo", "//asset.example.org/logo")]
    [InlineData("Links:Home", "https://alice@example.org/")]
    [InlineData("Features:unknown", "true")]
    [InlineData("Navigation:Hidden:0", "explore")]
    [InlineData("Instance:DefaultLocale", "es")]
    [InlineData("Instance:TimeZone", "No/Zone")]
    public void InvalidSettingsStopStartup(string key, string value)
    {
        var config = Settings();
        config[key] = value;
        Assert.Throws<InvalidOperationException>(() => Read(config));
    }

    [Theory]
    [InlineData("stories-east-service")]
    [InlineData("stories-post-logout")]
    [InlineData("stories--east")]
    [InlineData("arxtic")]
    [InlineData("9stories")]
    [InlineData("accounts-api")]
    [InlineData("realm-management")]
    public void ReservedInstanceIdsFail(string id)
    {
        var settings = Settings();
        settings["Instance:Id"] = id;
        Assert.Throws<InvalidOperationException>(() => Read(settings));
    }

    [Fact]
    public async Task WhatIsSwitchedOffIsNotThere()
    {
        var instance = InstanceConfigurationReader.ReadProduct(
            new ConfigurationManager { ["Features:apiKeys"] = "false" }, "stories", ["apiKeys", "mcp"]);
        await using var app = await TestApp.StartAsync(services => services.AddSingleton(instance), host =>
        {
            host.MapPost("/api/keys", () => "made").RequireInstanceFeature("apiKeys");
            host.MapPost("/api/tools", () => "made").RequireInstanceFeature("mcp");
        });
        var refused = await app.SendAsync("POST /api/keys");
        Assert.Contains("\"feature\":\"apiKeys\"", await refused.Content.ReadAsStringAsync());
        Assert.Equal((404, "feature-disabled"), await refused.CodeAsync());
        Assert.Equal(200, (int)(await app.SendAsync("POST /api/tools")).StatusCode);
    }

    [Fact]
    public void AccountsHasOneInstance()
    {
        var settings = new ConfigurationManager();
        var product = Read(settings);
        Assert.Equal("ayrport", product.Instance.Id);
        var accounts = InstanceConfigurationReader.ReadAccounts(settings);
        Assert.Equal("accounts", accounts.Instance.Id);
        Assert.False(accounts.Enabled("connectors"));
        settings["Instance:Id"] = "second";
        Assert.Throws<InvalidOperationException>(() => InstanceConfigurationReader.ReadAccounts(settings));
    }
}
