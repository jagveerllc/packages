using System.Net;
using System.Text.Json;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Ai;
using Jagveer.Platform.Runtime.Tools;
using Jagveer.Platform.Tests;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Xunit;

namespace Jagveer.Platform.Runtime.Tests;

public class AiTests
{
    private const string Good = """{"title":"Hello","note":null}""";

    private static readonly JsonElement Schema = ToolSchema.Root(ToolSchema.Obj(
        ToolSchema.Req("title", ToolSchema.Str(maxLength: 5)), ToolSchema.Opt("note", ToolSchema.OneOf(["a", "b"]))));

    private static readonly AiRequest Ask = new("Be brief.", "What is it? ü", "answer", Schema, 200);

    private static AiOptions Options(AiProvider provider) => new()
    {
        Provider = provider, Model = "model-one", ApiKey = "the-key", ProjectId = "a-project",
        BaseUrl = provider == AiProvider.OpenAI ? "https://ai.example/v1/" : null
    };

    private static string Google(string text, int input = 0, int output = 0) => JsonSerializer.Serialize(new
    {
        candidates = new[] { new { content = new { parts = new object[] { new { text = "Hm.", thought = true }, new { text } } }, finishReason = "STOP" } },
        usageMetadata = new { promptTokenCount = input, candidatesTokenCount = output, totalTokenCount = input + output }
    });

    private static IAiClient Client(FakeHttp http, AiOptions options, IGoogleAccess? google = null)
    {
        var settings = Microsoft.Extensions.Options.Options.Create(options);
        return new AiClient(new AiConnection(http.CreateClient(), settings, google ?? new Google_("a-token")), new AiModels(settings), NullLogger<AiClient>.Instance);
    }

    private sealed class Google_(string? token) : IGoogleAccess
    {
        public Task<string> GetTokenAsync(CancellationToken ct) => token is null ? throw new InvalidOperationException("No metadata server.") : Task.FromResult(token);
    }

    private static FakeHttp Answers(params string[] answers)
    {
        var left = new Queue<string>(answers);
        return new FakeHttp(_ => FakeHttp.Reply(HttpStatusCode.OK, left.Dequeue()));
    }

    private static JsonElement Json(string json) => JsonSerializer.Deserialize<JsonElement>(json);

    [Fact]
    public async Task GoogleGetsItsOwnFormat()
    {
        var http = Answers(Google(Good, 100, 20));
        var options = Options(AiProvider.Vertex);
        options.ThinkingLevel = AiThinkingLevel.Low;
        var answer = await Client(http, options).AskAsync(Ask, default);

        Assert.Equal("Hello", answer.Json.GetProperty("title").GetString());
        Assert.Equal(new AiUsage(100, 0, 20), answer.Usage);
        var sent = Assert.Single(http.Requests);
        Assert.Equal("POST v1/projects/a-project/locations/global/publishers/google/models/model-one:generateContent", sent.Line);
        Assert.Equal("a-token", sent.Token);
        Assert.Equal(
            """{"systemInstruction":{"parts":[{"text":"Be brief."}]},"contents":[{"role":"user","parts":[{"text":"What is it? ü"}]}],"generationConfig":{"responseMimeType":"application/json","responseJsonSchema":{"type":"object","properties":{"title":{"type":"string"},"note":{"type":["string","null"],"enum":["a","b",null]}},"required":["title"],"additionalProperties":false,"propertyOrdering":["title","note"]},"maxOutputTokens":200,"thinkingConfig":{"thinkingLevel":"LOW"}}}""",
            sent.Body);
    }

    [Fact]
    public async Task AServerThatSpeaksOpenAIsFormatGetsThat()
    {
        var http = Answers("""{"choices":[{"message":{"content":"```json\n{\"title\":\"Hi\"}\n```"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"prompt_tokens_details":{"cached_tokens":4},"completion_tokens":2,"total_tokens":12}}""");
        var answer = await Client(http, Options(AiProvider.OpenAI)).AskAsync(Ask, default);

        Assert.Equal("Hi", answer.Json.GetProperty("title").GetString());
        Assert.Equal(new AiUsage(10, 4, 2), answer.Usage);
        var sent = Assert.Single(http.Requests);
        Assert.Equal(("POST v1/chat/completions", "the-key"), (sent.Line, sent.Token));
        Assert.Equal(
            """{"model":"model-one","messages":[{"role":"system","content":"Be brief."},{"role":"user","content":"What is it? ü"}],"response_format":{"type":"json_schema","json_schema":{"name":"answer","schema":{"type":"object","properties":{"title":{"type":"string"},"note":{"type":["string","null"],"enum":["a","b",null]}},"required":["title","note"],"additionalProperties":false},"strict":true}},"max_completion_tokens":200}""",
            sent.Body);
    }

    [Fact]
    public async Task WhatIsNotRequiredMayBeNullInOpenAIsStrictMode()
    {
        var http = Answers("""{"choices":[{"message":{"content":"{\"home\":null,\"size\":null}"},"finish_reason":"stop"}]}""");
        var schema = Json("""
            {"type":"object","properties":{"home":{"$ref":"#/$defs/place","description":"Where."},"size":{"anyOf":[{"type":"string"},{"type":"integer"}]}},
             "$defs":{"place":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}}}
            """);
        await Client(http, Options(AiProvider.OpenAI)).AskAsync(Ask with { Schema = schema }, default);

        var sent = Json(http.Requests[0].Body).GetProperty("response_format").GetProperty("json_schema").GetProperty("schema");
        Assert.Equal(
            """{"home":{"description":"Where.","anyOf":[{"$ref":"#/$defs/place"},{"type":"null"}]},"size":{"anyOf":[{"type":"string"},{"type":"integer"},{"type":"null"}]}}""",
            sent.GetProperty("properties").GetRawText());
    }

    [Theory]
    [InlineData(null, "}}}")]
    [InlineData(AiThinkingLevel.Minimal, """},"effort":"low"}}""")]
    [InlineData(AiThinkingLevel.High, """},"effort":"high"}}""")]
    public async Task ClaudeGetsItsOwnFormat(AiThinkingLevel? level, string end)
    {
        var http = Answers("""{"content":[{"type":"thinking","thinking":"Hm."},{"type":"text","text":"{\"title\":\"Hi\"}"}],"stop_reason":"end_turn","usage":{"input_tokens":10,"cache_creation_input_tokens":5,"cache_read_input_tokens":3,"output_tokens":2}}""");
        var options = Options(AiProvider.Anthropic);
        options.ThinkingLevel = level;
        var answer = await Client(http, options).AskAsync(Ask with { Instruction = "" }, default);

        Assert.Equal(new AiUsage(18, 3, 2), answer.Usage);
        var sent = Assert.Single(http.Requests);
        Assert.Equal("POST v1/messages", sent.Line);
        Assert.StartsWith("""{"model":"model-one","max_tokens":200,"messages":[{"role":"user","content":"What is it? ü"}],"output_config":{"format":{"type":"json_schema","schema":{""", sent.Body);
        Assert.EndsWith("\"additionalProperties\":false}" + end, sent.Body);
    }

    [Fact]
    public async Task AnAnswerCanBeCorrectedOnceAndBothAreCharged()
    {
        var http = Answers(Google("""{"note":"c"}""", 100, 10), Google(Good, 130, 12));
        var answer = await Client(http, Options(AiProvider.Gemini)).AskAsync(Ask with { Repair = true }, default);

        Assert.Equal(new AiUsage(230, 0, 22), answer.Usage);
        var turns = Json(http.Requests[1].Body).GetProperty("contents").EnumerateArray().ToList();
        Assert.Equal(["user", "model", "user"], turns.Select(turn => turn.GetProperty("role").GetString()!));
        Assert.Equal("That isn't valid: $.title: is required; $.note: must be one of a, b. Answer again with the corrected JSON only.",
            turns[2].GetProperty("parts")[0].GetProperty("text").GetString());
    }

    [Theory]
    [InlineData(100, 0)]
    [InlineData(0, 100)]
    public async Task OfTwoCallsTheOneThatWasReportedIsCharged(int first, int second)
    {
        var http = Answers(Google("[]", first), Google(Good, second));
        var answer = await Client(http, Options(AiProvider.Gemini)).AskAsync(Ask with { Repair = true }, default);
        Assert.Equal(new AiUsage(100, 0, 0), answer.Usage);
    }

    [Fact]
    public async Task WhatWasUsedIsKnownWhenThereIsNoAnswer()
    {
        async Task<AiAnswerException> Fail(FakeHttp http, bool repair = false) =>
            await Assert.ThrowsAsync<AiAnswerException>(() => Client(http, Options(AiProvider.Gemini)).AskAsync(Ask with { Repair = repair }, default));

        var wrong = await Fail(Answers(Google("Sorry.", 100, 10)));
        Assert.Equal((new AiUsage(100, 0, 10), "The model's answer can't be used: the answer isn't JSON."), (wrong.Usage, wrong.Message));
        var twice = await Fail(Answers(Google("", 100, 10), Google("[]", 100, 10)), repair: true);
        Assert.Equal(new AiUsage(200, 0, 20), twice.Usage);

        // The second call fails, and the first one still cost something.
        var calls = 0;
        var broken = await Fail(new FakeHttp(_ => ++calls == 1 ? FakeHttp.Reply(HttpStatusCode.OK, Google("[]", 100, 10)) : FakeHttp.Reply(HttpStatusCode.ServiceUnavailable)), repair: true);
        Assert.Equal(new AiUsage(100, 0, 10), broken.Usage);
        var malformed = await Fail(Answers(Google("[]", 100, 10),
            """{"candidates":[5],"usageMetadata":{"promptTokenCount":3,"candidatesTokenCount":2}}"""), repair: true);
        Assert.Equal(new AiUsage(103, 0, 12), malformed.Usage);

        var declined = await Fail(Answers("""{"promptFeedback":{"blockReason":"SAFETY"},"usageMetadata":{"promptTokenCount":7,"totalTokenCount":7}}"""), repair: true);
        Assert.Equal((true, new AiUsage(7, 0, 0), "The model's answer can't be used: it stopped with SAFETY."), (declined.Declined, declined.Usage, declined.Message));
        // Two calls would cost twice and end the same.
        var stopped = await Fail(Answers("""{"candidates":[{"content":{"parts":[{"text":"Hm.","thought":null}]},"finishReason":"PROHIBITED_CONTENT"}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":1}}"""), repair: true);
        Assert.Equal((true, new AiUsage(7, 0, 1), "The model's answer can't be used: it stopped with PROHIBITED_CONTENT."), (stopped.Declined, stopped.Usage, stopped.Message));
        var cut = await Fail(Answers("""{"candidates":[{"content":{"parts":[{"text":"{\"title"}]},"finishReason":"MAX_TOKENS"}]}"""));
        Assert.Equal((false, null, "The model's answer can't be used: it stopped with MAX_TOKENS."), (cut.Declined, cut.Usage, cut.Message));
        Assert.Equal(new AiUsage(1, 0, 1), (await Fail(Answers("""{"candidates":[5],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":1}}"""))).Usage);
    }

    [Fact]
    public async Task ARefusalSaysThatNothingRan()
    {
        var quota = new FakeHttp(HttpStatusCode.TooManyRequests, """
            {"error":{"message":"You exceeded your quota.","details":[{"violations":[{"quotaId":"PerDay"}]},{"retryDelay":"12s"},{"other":1}]}}
            """);
        var refused = await Assert.ThrowsAsync<AiRefusedException>(() => Client(quota, Options(AiProvider.Gemini)).AskAsync(Ask, default));
        Assert.Equal((HttpStatusCode.TooManyRequests, "The AI provider 'gemini' answered 429. You exceeded your quota. Quota PerDay. Retry in 12s."), (refused.StatusCode, refused.Message));

        var none = new FakeHttp(HttpStatusCode.OK);
        await Assert.ThrowsAsync<AiRefusedException>(() => Client(none, Options(AiProvider.Vertex), new Google_(null)).AskAsync(Ask, default));
        Assert.Empty(none.Requests);

        var unknown = await Assert.ThrowsAsync<HttpRequestException>(() => Client(new FakeHttp(HttpStatusCode.BadGateway, "<html>"), Options(AiProvider.Gemini)).AskAsync(Ask, default));
        Assert.Equal("The AI provider 'gemini' answered 502. <html>", unknown.Message);
        await Assert.ThrowsAsync<HttpRequestException>(() => Client(new FakeHttp(HttpStatusCode.OK, "<html>"), Options(AiProvider.Gemini)).AskAsync(Ask, default));
        await Assert.ThrowsAsync<FeatureDisabledException>(() => Client(none, Options(AiProvider.None)).AskAsync(Ask, default));
    }

    [Fact]
    public async Task PatienceEndsAndACancelledRequestStaysCancelled()
    {
        var options = Microsoft.Extensions.Options.Options.Create(Options(AiProvider.Gemini));
        var client = new AiClient(new AiConnection(new HttpClient(new Silent()), options, new Google_("")), new AiModels(options), NullLogger<AiClient>.Instance);
        await Assert.ThrowsAsync<TimeoutException>(() => client.AskAsync(Ask with { Patience = TimeSpan.FromMilliseconds(20) }, default));
        using var cancelled = new CancellationTokenSource(20);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => client.AskAsync(Ask, cancelled.Token));
    }

    private sealed class Silent : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken);
            throw new InvalidOperationException();
        }
    }

    [Theory]
    // Thinking is output. What the cache had is a part of the input.
    [InlineData("""{"promptTokenCount":1200,"cachedContentTokenCount":1000,"candidatesTokenCount":250,"thoughtsTokenCount":50,"totalTokenCount":1500}""", 1200, 1000, 300)]
    // Google doesn't bill what its search tool found.
    [InlineData("""{"promptTokenCount":100,"toolUsePromptTokenCount":4000,"candidatesTokenCount":50,"totalTokenCount":4150}""", 100, 0, 50)]
    // Nothing is charged below its cost.
    [InlineData("""{"promptTokenCount":100,"totalTokenCount":400}""", 100, 0, 300)]
    [InlineData("""{"totalTokenCount":400}""", 0, 0, 400)]
    [InlineData("""{"promptTokenCount":-5,"cachedContentTokenCount":9,"candidatesTokenCount":3}""", 0, 0, 3)]
    public void UsageIsWhatGoogleBills(string report, long input, long cached, long output) =>
        Assert.Equal(new AiUsage(input, cached, output), AiUsage.Read(AiProvider.Vertex, Json($$"""{"usageMetadata":{{report}}}""")));

    [Theory]
    [InlineData("""{}""")]
    [InlineData("""{"usageMetadata":null}""")]
    [InlineData("""{"usageMetadata":{"promptTokenCount":"many"}}""")]
    [InlineData("""[]""")]
    public void NoReportIsNoUsage(string answer) => Assert.Null(AiUsage.Read(AiProvider.Gemini, Json(answer)));

    [Fact]
    public void DefaultCountsAsAChoiceAndModelIdentifiersIgnoreCase()
    {
        var options = Options(AiProvider.Gemini);
        for (var i = 0; i < 10; i++) options.Models.Add(new() { Id = "model-" + i });
        Assert.True(new AiOptionsValidator().Validate(null, options).Failed);
        var models = new AiModels(Microsoft.Extensions.Options.Options.Create(options));
        Assert.Equal(10, models.Offered.Count);
        Assert.Same(models.Default, models.Choose("MODEL-ONE"));
        options.Models = [new() { Id = "model-one" }, new() { Id = "MODEL-ONE" }];
        Assert.True(new AiOptionsValidator().Validate(null, options).Failed);
    }

    [Fact]
    public void TokensAreWeighed()
    {
        var options = Options(AiProvider.Gemini);
        options.ThinkingLevel = AiThinkingLevel.High;
        options.Models =
        [
            new() { Id = "gemini-4-neon", UsageMultiplier = 2, OutputMultiplier = 10, CachedInputMultiplier = 0.25m, ThinkingLevel = AiThinkingLevel.Low },
            new() { Id = "model-one", Name = " One " }, new() { Id = "plain" }
        ];
        var models = new AiModels(Microsoft.Extensions.Options.Options.Create(options));
        Assert.Equal(["model-one", "gemini-4-neon", "plain"], models.Offered.Select(model => model.Id));
        Assert.Equal(("One", true, AiThinkingLevel.High), (models.Default.Name, models.Default.Default, models.Default.ThinkingLevel));

        var neon = models.Choose("gemini-4-neon");
        Assert.Equal(("Gemini 4 Neon", AiThinkingLevel.Low), (neon.Name, neon.ThinkingLevel));
        Assert.Equal(200 * 2 + 25 + 50 * 10, neon.Weigh(new AiUsage(300, 100, 50)));
        Assert.Equal(1, neon.Weigh(new AiUsage(1, 1, 0)));
        Assert.Null(neon.Weigh(null));
        Assert.Equal(1000 * 2 + 500 * 10, neon.Reserve(1000, 500));

        Assert.Same(models.Default, models.Choose(""));
        Assert.Null(models.Find("gone"));
        Assert.Equal(400, Assert.Throws<RuleException>(() => models.Choose("gone")).Status);
        Assert.Equal((1m, null), (models.Named("cheap").UsageMultiplier, models.Named("cheap").ThinkingLevel));
        Assert.Equal("""{"id":"gemini-4-neon","name":"Gemini 4 Neon","usageMultiplier":2,"default":false}""", JsonSerializer.Serialize(neon, JsonSerializerOptions.Web));

        options.Provider = AiProvider.None;
        Assert.Empty(new AiModels(Microsoft.Extensions.Options.Options.Create(options)).Offered);
    }

    [Theory]
    [InlineData("none", null)]
    [InlineData("gemini;ApiKey=k", null)]
    [InlineData("gemini", "Ai:ApiKey is required")]
    [InlineData("vertex;ProjectId=a-project", null)]
    [InlineData("vertex;ProjectId=a-project;Location=evil.example/", "Ai:Location must be")]
    [InlineData("vertex;ProjectId=../x", "Ai:ProjectId must be")]
    [InlineData("openai;Model=m;BaseUrl=http://ollama:11434/v1", null)]
    [InlineData("openai;Model=m", "Ai:BaseUrl is required")]
    [InlineData("openai;BaseUrl=http://ollama/v1", "Ai:Model is required")]
    [InlineData("openai;Model=m;BaseUrl=https://user:pw@ai.example/v1", "Ai:BaseUrl must be")]
    [InlineData("anthropic;ApiKey=k", "Ai:Model is required")]
    [InlineData("gemini;ApiKey=k;Model=a b", "Ai:Model must be")]
    [InlineData("none;Models:0:Id=a;Models:1:Id=a", "Ai:Models lists a twice")]
    [InlineData("none;Models:0:Id=a;Models:0:OutputMultiplier=0", "has a multiplier")]
    [InlineData("none;Models:0:Id=", "Ai:Models:0:Id must be")]
    public void AWrongSettingStopsTheStart(string settings, string? problem)
    {
        var values = ("Provider=" + settings).Split(';').Select(x => x.Split('=', 2)).ToDictionary(x => "Ai:" + x[0], x => (string?)x[1]);
        using var services = new ServiceCollection().AddLogging().AddAi(new ConfigurationBuilder().AddInMemoryCollection(values).Build()).BuildServiceProvider();
        if (problem is null) Assert.IsType<AiClient>(services.GetRequiredService<IAiClient>());
        else Assert.Contains(problem, Assert.Throws<OptionsValidationException>(() => services.GetRequiredService<AiModels>()).Message);
    }
}
