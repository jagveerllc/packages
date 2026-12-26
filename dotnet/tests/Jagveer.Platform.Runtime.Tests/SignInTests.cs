using System.Security.Cryptography;
using System.Text.Json;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class SignInTests
{
    private sealed class Store : ISignInStore
    {
        public List<(SignedInPerson Person, SignedInWorkspaces? News)> Saved { get; } = [];

        public Task SaveAsync(SignedInPerson person, SignedInWorkspaces? workspaces, CancellationToken ct)
        {
            Saved.Add((person, workspaces));
            return Task.CompletedTask;
        }

        public Task SaveWorkspacesAsync(string sub, SignedInWorkspaces workspaces, CancellationToken ct) =>
            throw new InvalidOperationException("Nobody uses a key here.");
    }

    private static async Task<(TestApp App, Store Store)> StartAsync()
    {
        var store = new Store();
        return (await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(store)), store);
    }

    [Fact]
    public async Task ThePersonAndTheirWorkspacesAreStoredOnceForEachChange()
    {
        var (app, store) = await StartAsync();
        await using var _ = app;
        var issuedAt = DateTimeOffset.UtcNow;
        var token = TestApp.Token(workspaces: new[] { TestApp.Workspace() }, issuedAt: issuedAt);
        Assert.Equal("ada", await (await app.SendAsync("GET /api/me", token)).Content.ReadAsStringAsync());
        await app.SendAsync("GET /api/me", token);
        var later = TestApp.Token(workspaces: new[] { TestApp.Workspace() }, issuedAt: issuedAt.AddSeconds(5));
        await app.SendAsync("GET /api/me", later);
        await app.SendAsync("GET /api/open", later);

        Assert.All(store.Saved, saved => Assert.Equal(new SignedInPerson("ada", "Ada", "ada@example.org", true, null), saved.Person));
        Assert.Equal([true, false, true], store.Saved.Select(saved => saved.News is not null));
        var first = store.Saved[0].News!;
        Assert.Equal("Admin", Assert.Single(first.Entries).Role);
        Assert.Equal(issuedAt.ToUnixTimeSeconds(), first.IssuedAt.ToUnixTimeSeconds());
        Assert.Equal(first.Hash, store.Saved[2].News!.Hash);
    }

    [Fact]
    public async Task SomeoneWithoutWorkspacesIsNotSomeoneWhoseAccountIsBeingSetUp()
    {
        var (app, store) = await StartAsync();
        await using var _ = app;
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/me", TestApp.Token())).StatusCode);
        Assert.Empty(Assert.Single(store.Saved).News!.Entries);

        var notYet = await app.SendAsync("GET /api/me", TestApp.Token(claims: new() { ["workspaces"] = null }));
        Assert.Equal((403, "account-not-ready"), await notYet.CodeAsync());
        Assert.Single(store.Saved);
    }

    [Fact]
    public async Task WorkspacesThatCannotBeReadChangeNothingAndAreLoggedOnce()
    {
        var (app, store) = await StartAsync();
        await using var _ = app;
        var token = TestApp.Token(workspaces: new[] { new { id = "ws_1" } });
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/me", token)).StatusCode);
        await app.SendAsync("GET /api/me", token);
        Assert.All(store.Saved, saved => Assert.Null(saved.News));
        Assert.Single(app.Log.Entries, entry => entry.Level == LogLevel.Error);
    }

    [Fact]
    public async Task AFormerAddressOfAWorkspaceLeadsToItsNewOne()
    {
        await using var app = await TestApp.StartAsync(services => services.AddSingleton<ISignInStore>(new Store()), host =>
        {
            host.MapConfig("Stories", InstanceConfigurationReader.ReadProduct(host.Configuration, "stories", []));
            host.MapGet("/api/workspaces/{slug}/stories", (string slug) => slug).RequireAuthorization();
            host.MapGet("/api/tags/{slug}", (string slug) => slug).RequireAuthorization();
        });
        var before = Token("ws-x1y2", 1);
        Assert.Equal("ws-x1y2", await GetAsync("workspaces/ws-x1y2/stories", before));
        // Another member's token brings the news, and this one's is still the old one.
        await app.SendAsync("GET /api/me", TestApp.Token("grace", new[] { TestApp.Workspace(slug: "ada", revision: 3) }));
        Assert.Equal("ada", await GetAsync("workspaces/ws-x1y2/stories", before));
        var after = Token("ada", 3);
        Assert.Equal("ada", await GetAsync("workspaces/ada/stories", after));
        Assert.Equal("ada", await GetAsync("workspaces/ws-x1y2/stories", after));
        Assert.Equal("""{"slug":"ada"}""", await GetAsync("workspaces/ws-x1y2/address", after));
        Assert.Equal("ws-x1y2", await GetAsync("tags/ws-x1y2", after));

        // Nobody else learns whose address it was.
        var other = TestApp.Token("grace", new[] { TestApp.Workspace(id: "ws_2", slug: "grace") });
        Assert.Equal(404, (int)(await app.SendAsync("GET /api/workspaces/ws-x1y2/address", other)).StatusCode);
        Assert.Equal(401, (int)(await app.SendAsync("GET /api/workspaces/ws-x1y2/address")).StatusCode);

        // Back to the first one.
        Assert.Equal("ws-x1y2", await GetAsync("workspaces/ws-x1y2/stories", Token("ws-x1y2", 4)));
        Assert.Equal("ws-x1y2", await GetAsync("workspaces/ada/stories", after));
        Assert.DoesNotContain(app.Log.Entries, entry => entry.Level >= LogLevel.Warning);

        string Token(string slug, int revision) => TestApp.Token(workspaces: new[] { TestApp.Workspace(slug: slug, revision: revision) });

        async Task<string> GetAsync(string path, string token) => await (await app.SendAsync("GET /api/" + path, token)).Content.ReadAsStringAsync();
    }

    [Fact]
    public async Task AnAddressThatAnOperatorFreedBelongsToTheWorkspaceThatHasItNow()
    {
        var (app, _) = await StartAsync();
        await using var ends = app;
        await SignInAsync("ada", "ws_1", "studio", 9, "personal");
        await SignInAsync("ada", "ws_1", "ada", 10, "personal");
        await SignInAsync("grace", "ws_2", "studio", 2, "team");
        Assert.Equal(("ws_2", 2L, null), await StudioAsync());

        // A token from before doesn't take it back.
        await SignInAsync("ada", "ws_1", "studio", 9, "personal");
        Assert.Equal(("ws_2", 2L, null), await StudioAsync());

        Task SignInAsync(string sub, string id, string slug, int revision, string kind) => app.SendAsync("GET /api/me",
            TestApp.Token(sub, new[] { TestApp.Workspace(id: id, slug: slug, revision: revision, kind: kind) }));

        Task<(string, long, string?)> StudioAsync() => app.UseDbAsync(async db =>
        {
            var address = await db.Set<WorkspaceAddress>().AsNoTracking().SingleAsync(x => x.Slug == "studio");
            return (address.WorkspaceId, address.Revision, address.Subject);
        });
    }

    public static TheoryData<string, string> Refused()
    {
        using var other = RSA.Create(2048);
        return new()
        {
            { "nonsense", "not-a-token" },
            { "another app's", TestApp.Token(audience: "poems") },
            { "for another client", TestApp.Token(claims: new() { ["azp"] = "poems" }) },
            { "for no client", TestApp.Token(claims: new() { ["azp"] = null }) },
            { "an ID token", TestApp.Token(claims: new() { ["typ"] = "ID" }) },
            { "without a type", TestApp.Token(claims: new() { ["typ"] = null }) },
            { "a logout token", TestApp.Token(claims: new() { ["typ"] = null }, type: "logout+jwt") },
            { "an ID token without a type", TestApp.Token(claims: new() { ["typ"] = null, ["at_hash"] = "x" }) },
            { "from elsewhere", TestApp.Token(issuer: "https://login.example.net/realms/example") },
            { "too old", TestApp.Token(issuedAt: TestApp.Start.AddMinutes(-10)) },
            { "signed by someone else", TestApp.Token(key: new RsaSecurityKey(other.ExportParameters(true)) { KeyId = "one" }) }
        };
    }

    [Theory]
    [MemberData(nameof(Refused))]
    public async Task OnlyAccessTokensForThisAppOpenIt(string why, string token)
    {
        await using var app = await TestApp.StartAsync();
        var response = await app.SendAsync("GET /api/me", token);
        Assert.True((401, "unauthorized") == await response.CodeAsync(), why);
        Assert.Equal("Bearer error=\"invalid_token\"", response.Headers.WwwAuthenticate.ToString());
    }

    [Fact]
    public async Task ATokenMaySayWhatItIsInItsHeader()
    {
        await using var app = await TestApp.StartAsync();
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/me", TestApp.Token(claims: new() { ["typ"] = null }, type: "at+jwt"))).StatusCode);
    }

    [Fact]
    public async Task WithoutATokenTheAnswerSaysToSignIn()
    {
        await using var app = await TestApp.StartAsync();
        var response = await app.SendAsync("GET /api/me");
        Assert.Equal((401, "unauthorized"), await response.CodeAsync());
        Assert.Equal("Bearer", response.Headers.WwwAuthenticate.ToString());
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/open")).StatusCode);
    }

    [Fact]
    public async Task WhileSignInIsAwayNobodyIsSignedOut()
    {
        await using var app = await TestApp.StartAsync();
        app.Away = true;
        Assert.Equal((503, "accounts-unavailable"), await (await app.SendAsync("GET /api/me", TestApp.Token())).CodeAsync());
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/open")).StatusCode);
    }

    [Fact]
    public async Task ADeletedAccountOpensNothingAnymore()
    {
        await using var app = await TestApp.StartAsync();
        await app.SaveAsync(new DeletedAccount { Subject = "ada", EventId = 1 });
        Assert.Equal((403, "account-deleted"), await (await app.SendAsync("GET /api/me", TestApp.Token())).CodeAsync());
        Assert.Equal((403, "account-deleted"), await (await app.SendAsync("GET /api/stories", TestApp.Key)).CodeAsync());
        Assert.Equal(200, (int)(await app.SendAsync("GET /api/me", TestApp.Token("grace"))).StatusCode);
    }
}
