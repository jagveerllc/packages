using System.Text.Json;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>The tokens of a call. <paramref name="CachedInput"/> is a part of <paramref name="Input"/>, and thinking is a part of <paramref name="Output"/>.</summary>
public sealed record AiUsage(long Input, long CachedInput, long Output)
{
    public static AiUsage operator +(AiUsage a, AiUsage b) => new(a.Input + b.Input, a.CachedInput + b.CachedInput, a.Output + b.Output);

    /// <summary>
    /// What the provider reported with its answer, or null when it reported nothing that makes sense. Tokens that only its total
    /// has count as output, so that nothing is charged below its cost.
    /// </summary>
    public static AiUsage? Read(AiProvider provider, JsonElement answer)
    {
        if (answer.ValueKind != JsonValueKind.Object || !answer.TryGetProperty(provider is AiProvider.Gemini or AiProvider.Vertex ? "usageMetadata" : "usage", out var report) ||
            report.ValueKind != JsonValueKind.Object)
            return null;
        var usage = provider switch
        {
            AiProvider.OpenAI => Of(Count(report, "prompt_tokens"),
                report.TryGetProperty("prompt_tokens_details", out var details) ? Count(details, "cached_tokens") : 0,
                Count(report, "completion_tokens"), Count(report, "total_tokens")),
            AiProvider.Anthropic => Of(Count(report, "input_tokens") + Count(report, "cache_creation_input_tokens") + Count(report, "cache_read_input_tokens"),
                Count(report, "cache_read_input_tokens"), Count(report, "output_tokens"), 0),
            // What Google's own tools give the model to read is in the total, and Google doesn't bill it.
            _ => Of(Count(report, "promptTokenCount"), Count(report, "cachedContentTokenCount"),
                Count(report, "candidatesTokenCount") + Count(report, "thoughtsTokenCount"),
                Count(report, "totalTokenCount") - Count(report, "toolUsePromptTokenCount"))
        };
        return usage.Input + usage.Output > 0 ? usage : null;
    }

    private static AiUsage Of(long input, long cached, long output, long total) =>
        new(input, Math.Min(cached, input), output + Math.Max(0, total - input - output));

    private static long Count(JsonElement report, string name) =>
        report.ValueKind == JsonValueKind.Object && report.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number &&
        value.TryGetInt64(out var count) && count > 0
            ? count
            : 0;
}
