using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Tools;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>A question to the model whose answer is JSON.</summary>
/// <param name="Instruction">What holds for the whole request. Text from people and other services belongs in <paramref name="Prompt"/>.</param>
/// <param name="Name">What the answer is, for the provider and the logs: letters, digits, <c>_</c> and <c>-</c>.</param>
/// <param name="Schema">
/// What the answer looks like, as JSON Schema. The provider holds the model to its structure. Lengths and counts are for
/// the caller to check. The model writes properties in the order they have here.
/// </param>
/// <param name="MaxOutput">The most tokens it may write, thinking included.</param>
public sealed record AiRequest(string Instruction, string Prompt, string Name, JsonElement Schema, int MaxOutput)
{
    /// <summary>One of <see cref="AiModels"/>. Null is the default.</summary>
    public AiModel? Model { get; init; }

    /// <summary>When the answer doesn't fit the schema, show it to the model once and let it correct it. That is charged too.</summary>
    public bool Repair { get; init; }

    /// <summary>How long the whole request may take. At most five minutes for each call.</summary>
    public TimeSpan? Patience { get; init; }
}

/// <param name="Usage">Of every call that was made. Null when the provider didn't say.</param>
public sealed record AiAnswer(JsonElement Json, AiUsage? Usage);

/// <summary>
/// The model ran and there is nothing to use: it declined, stopped at the limit, or didn't keep to the schema. The usage happened,
/// so the app decides who pays for it.
/// </summary>
public sealed class AiAnswerException(string message, AiUsage? usage, bool declined = false, Exception? inner = null) : Exception(message, inner)
{
    public AiUsage? Usage { get; } = usage;

    /// <summary>The provider's safety rules refused the question or stopped the answer. Asking the same again changes nothing.</summary>
    public bool Declined { get; } = declined;
}

/// <summary>Asks the model of <c>Ai:*</c>. Tests replace it.</summary>
public interface IAiClient
{
    /// <exception cref="FeatureDisabledException">AI is off in this installation.</exception>
    /// <exception cref="AiRefusedException">Nothing ran, so nothing is charged.</exception>
    /// <exception cref="HttpRequestException">Nobody knows whether it ran.</exception>
    /// <exception cref="AiAnswerException">It ran, and there is no answer.</exception>
    /// <exception cref="TimeoutException">It took longer than <see cref="AiRequest.Patience"/>.</exception>
    Task<AiAnswer> AskAsync(AiRequest request, CancellationToken ct);
}

internal sealed partial class AiClient(AiConnection connection, AiModels models, ILogger<AiClient> logger) : IAiClient
{
    private sealed record Turn(bool Person, string Text);

    private sealed record Written(string Text, AiUsage? Usage, bool Declined, string? Stopped);

    public async Task<AiAnswer> AskAsync(AiRequest request, CancellationToken ct)
    {
        if (!models.Enabled) throw new FeatureDisabledException("ai");
        ArgumentException.ThrowIfNullOrWhiteSpace(request.Prompt);
        if (!SchemaName().IsMatch(request.Name)) throw new ArgumentException("A name has 1 to 64 letters, digits, _ and -.", nameof(request));

        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        if (request.Patience is { } patience) limit.CancelAfter(patience);
        var model = request.Model ?? models.Default;
        using var measured = new AiCall(connection.Provider, model);
        AiUsage? usage = null;
        try
        {
            var question = new Turn(true, request.Prompt);
            var first = await SendAsync(model, request, [question], limit.Token);
            measured.Usage = usage = first.Usage;
            var (json, problem) = Read(first.Text, request.Schema);
            if (json is null && request.Repair && !first.Declined)
            {
                logger.LogInformation("The model's {Name} was refused ({Problem}). It may correct it once", request.Name, problem);
                // There is nothing to correct in an empty answer.
                Turn[] turns = first.Text == "" ? [question] : [question, new(false, first.Text), new(true, $"That isn't valid: {problem}. Answer again with the corrected JSON only.")];
                Written second;
                try
                {
                    second = await SendAsync(model, request, turns, limit.Token);
                }
                catch (AiAnswerException error)
                {
                    measured.Usage = usage = Sum(usage, error.Usage);
                    throw new AiAnswerException(error.Message, usage, error.Declined, error);
                }
                measured.Usage = usage = Sum(usage, second.Usage);
                (first, (json, problem)) = (second, Read(second.Text, request.Schema));
            }
            if (json is not { } answer)
                throw new AiAnswerException($"The model's {request.Name} can't be used: {(first.Stopped is null ? problem : $"it stopped with {first.Stopped}")}.", usage, first.Declined);
            measured.Succeeded = true;
            return new(answer, usage);
        }
        catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
        {
            if (usage is not null) throw new AiAnswerException("The model's corrected answer took too long.", usage, inner: ex);
            throw new TimeoutException("The AI provider took too long.", ex);
        }
        catch (HttpRequestException ex) when (usage is not null)
        {
            throw new AiAnswerException("The model couldn't correct its answer.", usage, inner: ex);
        }
    }

    /// <summary>Of two calls. When the provider reported only one of them, that one counts: it is what is known.</summary>
    private static AiUsage? Sum(AiUsage? first, AiUsage? second) => first is null ? second : second is null ? first : first + second;

    private async Task<Written> SendAsync(AiModel model, AiRequest request, IReadOnlyList<Turn> turns, CancellationToken ct)
    {
        var instruction = string.IsNullOrWhiteSpace(request.Instruction) ? null : request.Instruction;
        object body = connection.Provider switch
        {
            AiProvider.OpenAI => new
            {
                model = model.Id,
                messages = (instruction is null ? [] : new[] { new { role = "system", content = instruction } })
                    .Concat(turns.Select(turn => new { role = turn.Person ? "user" : "assistant", content = turn.Text })),
                response_format = new { type = "json_schema", json_schema = new { name = request.Name, schema = AiSchemas.ForOpenAI(request.Schema), strict = true } },
                max_completion_tokens = request.MaxOutput,
                reasoning_effort = model.ThinkingLevel?.ToString().ToLowerInvariant()
            },
            AiProvider.Anthropic => new
            {
                model = model.Id,
                max_tokens = request.MaxOutput,
                system = instruction,
                messages = turns.Select(turn => new { role = turn.Person ? "user" : "assistant", content = turn.Text }),
                output_config = new
                {
                    format = new { type = "json_schema", schema = AiSchemas.ForAnthropic(request.Schema) },
                    // Claude has no minimal.
                    effort = model.ThinkingLevel is AiThinkingLevel.Minimal ? "low" : model.ThinkingLevel?.ToString().ToLowerInvariant()
                }
            },
            _ => new
            {
                systemInstruction = instruction is null ? null : new { parts = new[] { new { text = instruction } } },
                contents = turns.Select(turn => new { role = turn.Person ? "user" : "model", parts = new[] { new { text = turn.Text } } }),
                generationConfig = new
                {
                    responseMimeType = "application/json",
                    responseJsonSchema = AiSchemas.ForGoogle(request.Schema),
                    maxOutputTokens = request.MaxOutput,
                    thinkingConfig = model.ThinkingLevel is { } level ? new { thinkingLevel = level.ToString().ToUpperInvariant() } : null
                }
            }
        };
        var answer = await connection.SendAsync(model, body, ct);
        var usage = AiUsage.Read(connection.Provider, answer);
        try
        {
            var (text, stopped, declined) = connection.Provider switch
            {
                AiProvider.OpenAI => ReadOpenAI(answer),
                AiProvider.Anthropic => ReadAnthropic(answer),
                _ => ReadGoogle(answer)
            };
            return new(text.Trim(), usage, declined, stopped);
        }
        catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or IndexOutOfRangeException)
        {
            throw new AiAnswerException("The AI provider's answer has another form than its documentation says.", usage, inner: ex);
        }
    }

    /// <summary>Why Google stops an answer that breaks a rule. Its other reasons are about length and tools.</summary>
    private static readonly string[] GoogleRefusals = ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "MODEL_ARMOR"];

    private static (string Text, string? Stopped, bool Declined) ReadGoogle(JsonElement answer)
    {
        if (!answer.TryGetProperty("candidates", out var candidates) || candidates.GetArrayLength() == 0)
        {
            var blocked = answer.TryGetProperty("promptFeedback", out var feedback) && feedback.TryGetProperty("blockReason", out var why) ? why.GetString() : null;
            return ("", blocked, blocked is not null);
        }
        var reason = candidates[0].TryGetProperty("finishReason", out var finish) ? finish.GetString() : null;
        var parts = candidates[0].TryGetProperty("content", out var content) && content.TryGetProperty("parts", out var list) ? list.EnumerateArray().ToList() : [];
        return (Join(parts.Where(part => !part.TryGetProperty("thought", out var thought) || thought.ValueKind != JsonValueKind.True)), reason == "STOP" ? null : reason,
            GoogleRefusals.Contains(reason));
    }

    private static (string Text, string? Stopped, bool Declined) ReadOpenAI(JsonElement answer)
    {
        var choice = answer.GetProperty("choices")[0];
        var message = choice.GetProperty("message");
        var reason = choice.TryGetProperty("finish_reason", out var finish) ? finish.GetString() : null;
        var content = message.TryGetProperty("content", out var value) ? value : default;
        // Some servers answer in parts.
        var text = content.ValueKind == JsonValueKind.Array ? Join(content.EnumerateArray()) : content.ValueKind == JsonValueKind.String ? content.GetString()! : "";
        var refused = reason == "content_filter" || message.TryGetProperty("refusal", out var refusal) && refusal.ValueKind == JsonValueKind.String;
        return (text, refused ? "a refusal" : reason == "stop" ? null : reason, refused);
    }

    private static (string Text, string? Stopped, bool Declined) ReadAnthropic(JsonElement answer)
    {
        var reason = answer.TryGetProperty("stop_reason", out var stop) ? stop.GetString() : null;
        return (Join(answer.GetProperty("content").EnumerateArray().Where(part => part.GetProperty("type").GetString() == "text")),
            reason == "end_turn" ? null : reason, reason == "refusal");
    }

    private static string Join(IEnumerable<JsonElement> parts) =>
        parts.Aggregate(new StringBuilder(), (all, part) => part.TryGetProperty("text", out var text) ? all.Append(text.GetString()) : all).ToString();

    private static (JsonElement? Json, string? Problem) Read(string text, JsonElement schema)
    {
        // A server that doesn't hold the model to the schema may put a Markdown fence around it.
        if (Fence().Match(text) is { Success: true } fenced) text = fenced.Groups[1].Value;
        if (text == "") return (null, "the answer is empty");
        try
        {
            var json = JsonSerializer.Deserialize<JsonElement>(text);
            var problem = string.Join("; ", SchemaCheck.Answer(schema, json).Take(3));
            return problem == "" ? (json, null) : (null, problem);
        }
        catch (JsonException)
        {
            return (null, "the answer isn't JSON");
        }
    }

    [GeneratedRegex(@"\A```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\z")]
    private static partial Regex Fence();

    [GeneratedRegex(@"\A[a-zA-Z0-9_-]{1,64}\z")]
    private static partial Regex SchemaName();
}
