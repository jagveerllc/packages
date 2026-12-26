using System.Data.Common;
using System.Text;
using FluentValidation;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Handlers;
using Jagveer.Platform.Runtime.Problems;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Tests;

public sealed record MakeStory(string? Title, string[] Tags) : IRequest<string>;

internal sealed class MakeStoryValidator : AbstractValidator<MakeStory>
{
    public MakeStoryValidator()
    {
        RuleFor(x => x.Title).NotEmpty().WithMessage("Give it a title");
        RuleForEach(x => x.Tags).MaximumLength(5).WithMessage("Tags have up to 5 letters.");
        RuleFor(x => x.Tags).Must(tags => tags.Length < 3).WithProblem(() => new LimitReachedException("tags", 2));
    }
}

internal sealed class MakeStoryHandler : IRequestHandler<MakeStory, string>
{
    public Task<string> Handle(MakeStory request, CancellationToken cancellationToken) => Task.FromResult(request.Title!);
}

public sealed class ProblemTests
{
    private sealed class OwnException : Exception;

    /// <summary>What a driver throws, inside what Entity Framework throws.</summary>
    private sealed class Refused(string state) : DbException("password=1")
    {
        public override string SqlState => state;
    }

    private static Task<TestApp> StartAsync(Exception? thrown = null) => TestApp.StartAsync(
        services =>
        {
            services.AddHandlers(typeof(ProblemTests).Assembly);
            services.AddProblems(options => options.Map<OwnException>(_ => new RuleException(410)));
        },
        routes =>
        {
            routes.MapGet("/api/fail/{secret}", string (string secret) => throw thrown!);
            routes.MapPost("/api/make", (MakeStory story, ISender sender) => sender.Send(story));
        });

    private static StringContent Json(string json) => new(json, Encoding.UTF8, "application/json");

    [Fact]
    public async Task AProblemSaysWhatItIsAndWhereToGo()
    {
        await using var app = await StartAsync(new LimitReachedException("stories", 3, "This plan includes 3 stories."));
        var response = await app.SendAsync("GET /api/fail/x");
        Assert.Equal((402, "limit-reached"), await response.CodeAsync());
        var problem = await response.ProblemAsync();
        Assert.Equal("This plan includes 3 stories.", problem.GetProperty("detail").GetString());
        Assert.Equal(("stories", 3), (problem.GetProperty("limit").GetString(), problem.GetProperty("max").GetInt32()));
        Assert.Equal("https://account.example.org/billing?product=stories", problem.GetProperty("links").GetProperty("upgrade").GetString());
    }

    public static TheoryData<Exception, int, string> Faults() => new()
    {
        { new InvalidOperationException("password=1"), 500, "internal-error" },
        { new ArgumentException("password=1"), 500, "internal-error" },
        { new KeyNotFoundException("password=1"), 500, "internal-error" },
        { new UnauthorizedAccessException("password=1"), 500, "internal-error" },
        { new HttpRequestException("password=1"), 502, "upstream-error" },
        { new TimeoutException("password=1"), 504, "timeout" },
        { new OperationCanceledException("password=1"), 503, "unavailable" },
        { new DbUpdateConcurrencyException("password=1"), 409, "conflict" },
        { new DbUpdateException("password=1", new Refused("23505")), 409, "conflict" },
        { new DbUpdateException("password=1", new Refused("22P05")), 400, "invalid-request" },
        { new Refused("22021"), 400, "invalid-request" },
        { new Refused("42P01"), 500, "internal-error" },
        { new RuleException(404), 404, "not-found" },
        { new OwnException(), 410, "gone" }
    };

    [Theory]
    [MemberData(nameof(Faults))]
    public async Task AFaultNeverSaysWhy(Exception thrown, int status, string code)
    {
        await using var app = await StartAsync(thrown);
        var response = await app.SendAsync("GET /api/fail/in-the-address");
        Assert.Equal((status, code), await response.CodeAsync());
        Assert.DoesNotContain("password", await response.Content.ReadAsStringAsync());
        Assert.DoesNotContain(app.Log.Entries, entry =>
            entry.Level >= LogLevel.Information && entry.Message.Contains("answered") && entry.Message.Contains("in-the-address"));
        Assert.Equal(status == 500, app.Log.Entries.Any(entry => entry.Level == LogLevel.Error));
    }

    [Fact]
    public async Task AValidatorAnswersForEachMember()
    {
        await using var app = await StartAsync();
        var response = await app.SendAsync("POST /api/make", body: Json("""{"title":"","tags":["long tag"]}"""));
        Assert.Equal((400, "invalid-request"), await response.CodeAsync());
        var problem = await response.ProblemAsync();
        Assert.Equal("Give it a title. Tags have up to 5 letters.", problem.GetProperty("detail").GetString());
        Assert.Equal("Give it a title", problem.GetProperty("errors").GetProperty("title")[0].GetString());
        Assert.Equal("Tags have up to 5 letters.", problem.GetProperty("errors").GetProperty("tags[0]")[0].GetString());

        var own = await app.SendAsync("POST /api/make", body: Json("""{"title":"One","tags":["a","b","c"]}"""));
        Assert.Equal((402, "limit-reached"), await own.CodeAsync());
        var made = await app.SendAsync("POST /api/make", body: Json("""{"title":"One","tags":[]}"""));
        Assert.Equal("One", await made.Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("{", null)]
    [InlineData("", null)]
    [InlineData("""{"title":1,"tags":[]}""", "title")]
    [InlineData("""{"title":"One","tags":[1]}""", "tags[0]")]
    [InlineData("""{"title":"One","tags":[],"title":"Two"}""", "title")]
    public async Task ABodyThatCannotBeReadNamesTheMemberAndNoType(string body, string? member)
    {
        await using var app = await StartAsync();
        var response = await app.SendAsync("POST /api/make", body: Json(body));
        Assert.Equal((400, "invalid-request"), await response.CodeAsync());
        Assert.DoesNotContain("System.", await response.Content.ReadAsStringAsync());
        var problem = await response.ProblemAsync();
        Assert.Equal(member, problem.TryGetProperty("member", out var found) ? found.GetString() : null);
    }

    [Fact]
    public async Task TheFrameworksOwnAnswersLookTheSame()
    {
        await using var app = await StartAsync();
        Assert.Equal((404, "not-found"), await (await app.SendAsync("GET /api/nothing")).CodeAsync());
        Assert.Equal((405, "method-not-allowed"), await (await app.SendAsync("GET /api/make")).CodeAsync());
        Assert.Equal((415, "unsupported-media-type"), await (await app.SendAsync("POST /api/make", body: new StringContent("title"))).CodeAsync());
    }
}
