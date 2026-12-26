using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>
/// A model, and how many <c>ai_tokens</c> its tokens count as. The app lists the offered ones as <c>settings.ai.models</c> of
/// <c>GET /api/config</c>, where <c>app-ai-model</c> reads them.
/// </summary>
public sealed record AiModel(
    string Id,
    string Name,
    decimal UsageMultiplier,
    [property: JsonIgnore] decimal OutputMultiplier,
    [property: JsonIgnore] decimal CachedInputMultiplier,
    [property: JsonIgnore] AiThinkingLevel? ThinkingLevel,
    bool Default)
{
    /// <summary>What to charge for a call. Null when the provider didn't say what it used: then charge what was held.</summary>
    public long? Weigh(AiUsage? usage) => usage is null
        ? null
        : Whole((usage.Input - usage.CachedInput) * UsageMultiplier + usage.CachedInput * CachedInputMultiplier + usage.Output * OutputMultiplier);

    /// <summary>What to hold before a call: the most it can cost.</summary>
    public long Reserve(long input, long maxOutput) => Whole(input * UsageMultiplier + maxOutput * OutputMultiplier);

    private static long Whole(decimal tokens) => (long)Math.Ceiling(tokens);
}

/// <summary>The models of <c>Ai:*</c>.</summary>
public sealed class AiModels
{
    private readonly AiOptions _options;

    public AiModels(IOptions<AiOptions> options)
    {
        _options = options.Value;
        var id = string.IsNullOrWhiteSpace(_options.Model) ? AiOptions.DefaultGeminiModel : _options.Model.Trim();
        Default = Create(id, isDefault: true);
        Offered = Enabled
            ? [Default, .. _options.Models.Select(model => model.Id.Trim()).Where(other => !string.Equals(other, id, StringComparison.OrdinalIgnoreCase))
                .Take(AiOptionsValidator.MaxModels - 1).Select(other => Create(other, false))]
            : [];
    }

    public bool Enabled => _options.Enabled;

    public AiModel Default { get; }

    /// <summary>What people may choose, the default first. Empty while AI is off.</summary>
    public IReadOnlyList<AiModel> Offered { get; }

    /// <summary>The model that a request names. None is the default.</summary>
    /// <exception cref="RuleException">400: it isn't on offer.</exception>
    public AiModel Choose(string? id) => string.IsNullOrEmpty(id) ? Default : Find(id) ?? throw new RuleException(400, "Choose one of the offered AI models.");

    /// <summary>For a choice that was stored: null when the model is no longer on offer.</summary>
    public AiModel? Find(string? id) => Offered.FirstOrDefault(model => string.Equals(model.Id, id, StringComparison.OrdinalIgnoreCase));

    /// <summary>A model that people don't choose, such as a cheaper one that the app has a setting for. Its entry has its weights.</summary>
    public AiModel Named(string id) => string.Equals(id.Trim(), Default.Id, StringComparison.OrdinalIgnoreCase) ? Default : Create(id.Trim(), isDefault: false);

    private AiModel Create(string id, bool isDefault)
    {
        var entry = _options.Models.Find(model => string.Equals(model.Id.Trim(), id, StringComparison.OrdinalIgnoreCase));
        var input = entry?.UsageMultiplier ?? 1;
        return new(id, string.IsNullOrWhiteSpace(entry?.Name) ? NameOf(id) : entry.Name.Trim(), input, entry?.OutputMultiplier ?? input,
            entry?.CachedInputMultiplier ?? input, entry?.ThinkingLevel ?? (isDefault ? _options.ThinkingLevel : null), isDefault);
    }

    private static string NameOf(string id) =>
        string.Join(' ', id.Split('-', StringSplitOptions.RemoveEmptyEntries).Select(part => char.ToUpperInvariant(part[0]) + part[1..]));
}
