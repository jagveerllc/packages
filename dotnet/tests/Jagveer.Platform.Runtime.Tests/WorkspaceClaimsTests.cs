using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Workspaces;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class WorkspaceClaimsTests
{
    private static readonly DateTimeOffset End = new(2035, 10, 1, 0, 0, 0, TimeSpan.Zero);

    private static readonly string Example = File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/workspaces-v1.json"));

    private static string Row => Example.Trim()[1..^1];

    [Fact]
    public void AccountsWritesWhatTheAppsRead()
    {
        var claim = new WorkspaceClaim("ws_shared", "studio", "Studio", "team", "admin", 7, new Dictionary<string, ProductClaim>
        {
            ["stories-east"] = new("team", ["publish"], new Dictionary<string, int> { ["members"] = 5 }) { Unlimited = ["games"] }
        })
        { ValidUntil = End.UtcDateTime };
        var json = WorkspaceClaims.Serialize([claim]);
        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(Example), JsonNode.Parse(json)));

        var read = Assert.Single(WorkspaceClaims.Parse(json, "stories-east").Entries!);
        Assert.Equal(("ws_shared", "studio", "Studio", "team", "Admin", 7L), (read.Id, read.Slug, read.Name, read.Kind, read.Role, read.Revision));
        Assert.True(read.Entitlements is { Included: true, Tier: "team", ValidUntil: not null });
        Assert.Equal(End, read.Entitlements.ValidUntil);
        Assert.True(read.Entitlements.HasFeature("publish"));
        Assert.Equal(5, read.Entitlements.Limit("members"));
        Assert.Null(read.Entitlements.Limit("games"));

        Assert.False(Assert.Single(WorkspaceClaims.Parse(json, "stories-west").Entries!).Entitlements.Included);
    }

    [Fact]
    public void WhoRunsTheInstallationHasNoLimitOnUsage()
    {
        var limits = new Dictionary<string, int> { ["members"] = 5 };
        static WorkspaceEntitlements Plan(ProductClaim product) => Assert.Single(WorkspaceClaims.Parse(WorkspaceClaims.Serialize(
            [new WorkspaceClaim("ws_shared", "studio", "Studio", "team", "admin", 7, new Dictionary<string, ProductClaim> { ["stories"] = product })]),
            "stories").Entries!).Entitlements;

        var plan = Plan(new("enterprise", [], limits) { Unlimited = [ProductClaim.Usage] });
        Assert.True(plan.UsageUnlimited);
        Assert.True(WorkspaceEntitlements.Read(plan.Serialize(), End).UsageUnlimited);
        // Not because of the tier, or because Accounts said nothing about it.
        Assert.False(Plan(new("enterprise", [], limits) { Unlimited = ["games"] }).UsageUnlimited);
        Assert.False(WorkspaceEntitlements.NotIncluded.UsageUnlimited);
    }

    [Theory]
    [InlineData("\"team\",\n    \"role\"", "\"personal\",\n    \"role\"")]
    [InlineData("\"kind\": \"team\"", "\"kind\": \"group\"")]
    [InlineData("\"admin\"", "0")]
    [InlineData("\"admin\"", "\"Admin\"")]
    [InlineData("2035-10-01T00:00:00Z", "2035-10-01T00:00:00+01:00")]
    [InlineData("2035-10-01T00:00:00Z", "2035-10-01T00:00:00")]
    [InlineData("\"v\": 7", "\"v\": 1, \"v\": 2")]
    [InlineData("\"v\": 7", "\"v\": \"7\"")]
    [InlineData("\"v\": 7,", "")]
    [InlineData("\"slug\": \"studio\"", "\"slug\": \"a\"")]
    [InlineData("\"name\": \"Studio\"", "\"name\": \" \"")]
    [InlineData("\"tier\": \"team\"", "\"tier\": null")]
    [InlineData("[\"publish\"]", "[\"publish\", \"publish\"]")]
    [InlineData("[\"publish\"]", "null")]
    [InlineData("\"members\": 5", "\"members\": -1")]
    [InlineData("\"members\": 5", "\"members\": null")]
    [InlineData("\"members\": 5", "\"games\": 5")]
    [InlineData("[\"games\"]", "null")]
    public void OneWrongEntryRefusesTheWholeClaim(string from, string to)
    {
        Assert.Contains(from, Row, StringComparison.Ordinal);
        var good = Row.Replace("ws_shared", "ws_other").Replace("studio", "other");
        Assert.Equal(2, WorkspaceClaims.Parse($"[{good},{Row}]", "stories-east").Entries!.Count);
        var result = WorkspaceClaims.Parse($"[{good},{Row.Replace(from, to)}]", "stories-east");
        Assert.Null(result.Entries);
        Assert.NotNull(result.Error);
    }

    [Fact]
    public void AnEmptyListIsNotAWrongOne()
    {
        Assert.Empty(WorkspaceClaims.Parse("[]", "stories-east").Entries!);
        foreach (var wrong in new[] { "{}", "null", "[false]", "[", "1", "true", "\"[]\"", "[{\"id\":\"\\ud800\"}]" })
            Assert.Null(WorkspaceClaims.Parse(wrong, "stories-east").Entries);
    }

    [Fact]
    public void WorkspacesAndSlugsAppearOnceAndThereAreAtMostFifty()
    {
        Assert.Null(WorkspaceClaims.Parse($"[{Row},{Row.Replace("studio", "other")}]", "stories-east").Entries);
        Assert.Null(WorkspaceClaims.Parse($"[{Row},{Row.Replace("ws_shared", "ws_other")}]", "stories-east").Entries);
        string Many(int count) => $"[{string.Join(',', Enumerable.Range(0, count).Select(i => Row.Replace("ws_shared", $"ws{i}").Replace("studio", $"team-{i}")))}]";
        Assert.Equal(50, WorkspaceClaims.Parse(Many(50), "stories-east").Entries!.Count);
        Assert.Equal("more than 50 workspaces", WorkspaceClaims.Parse(Many(51), "stories-east").Error);
    }

    [Fact]
    public void ThePlanIsTheSameAfterItWasStored()
    {
        var plan = Assert.Single(WorkspaceClaims.Parse(Example, "stories-east").Entries!).Entitlements;
        var stored = WorkspaceEntitlements.Read(plan.Serialize(), End.AddTicks(-1));
        Assert.True(stored.Allows(plan));
        Assert.Equal(End, stored.ValidUntil);
        Assert.Equal(plan.Serialize(), stored.Serialize());
        Assert.False(stored.Allows(plan with { Features = new HashSet<string>() }));
        Assert.False(stored.Allows(plan with { Limits = new Dictionary<string, int?> { ["members"] = 5, ["games"] = 5 } }));
        Assert.Null(WorkspaceEntitlements.NotIncluded.Serialize());
    }

    [Fact]
    public void AfterItsEndAPlanAllowsNothingItAddedAndTheAppStillOpens()
    {
        var stored = Assert.Single(WorkspaceClaims.Parse(Example, "stories-east").Entries!).Entitlements.Serialize();
        var ended = WorkspaceEntitlements.Read(stored, End);
        ended.RequireIncluded();
        Assert.Equal("free", ended.Tier);
        Assert.Throws<FeatureNotIncludedException>(() => ended.RequireFeature("publish"));
        Assert.Throws<LimitReachedException>(() => ended.RequireBelowLimit("games", 0));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("{")]
    [InlineData("{\"tier\":\"pro\"}")]
    public void WithoutAReadablePlanTheAppIsNotIncluded(string? stored)
    {
        var plan = WorkspaceEntitlements.Read(stored, End);
        Assert.Throws<ProductNotIncludedException>(plan.RequireIncluded);
        Assert.False(plan.HasFeature("publish"));
        Assert.Equal(0, plan.Limit("games"));
    }

    [Fact]
    public void ALimitCountsWhatIsThereBeforeOneIsAdded()
    {
        var plan = Assert.Single(WorkspaceClaims.Parse(Example, "stories-east").Entries!).Entitlements;
        plan.RequireBelowLimit("members", 4);
        plan.RequireBelowLimit("games", int.MaxValue);
        var refusal = Assert.Throws<LimitReachedException>(() => plan.RequireBelowLimit("members", 5, "This plan includes 5 people."));
        Assert.Equal((5, "This plan includes 5 people."), (refusal.Max, refusal.Message));
        // Accounts never named it.
        Assert.Throws<LimitReachedException>(() => plan.RequireBelowLimit("boards", 0));
    }
}
