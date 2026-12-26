using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Ai;

public enum AiProvider
{
    /// <summary>Everything that needs a model is off.</summary>
    None,

    /// <summary>Google's Gemini API, with <c>Ai:ApiKey</c>.</summary>
    Gemini,

    /// <summary>Gemini on Google Cloud, as the app's own Google identity.</summary>
    Vertex,

    /// <summary>Any server that speaks OpenAI's Chat Completions, at <c>Ai:BaseUrl</c>.</summary>
    OpenAI,

    /// <summary>Claude, with <c>Ai:ApiKey</c>.</summary>
    Anthropic
}

/// <summary>How much a model thinks before it answers. It takes time, and is charged as output.</summary>
public enum AiThinkingLevel { Minimal, Low, Medium, High }

/// <summary><c>Ai</c>: which model the app uses, and which others people may choose.</summary>
public sealed class AiOptions
{
    public const string SectionName = "Ai";

    internal const string DefaultGeminiModel = "gemini-3.5-flash-lite";

    public AiProvider Provider { get; set; }

    /// <summary>The model for everything that doesn't name one. Google's providers have a default.</summary>
    public string? Model { get; set; }

    /// <summary>Secret. Optional for <c>openai</c>: a local server needs none.</summary>
    public string? ApiKey { get; set; }

    /// <summary>Where <c>openai</c> is, up to and without <c>/chat/completions</c>. <c>anthropic</c> has a default.</summary>
    public string? BaseUrl { get; set; }

    /// <summary><c>vertex</c>: the Google Cloud project.</summary>
    public string? ProjectId { get; set; }

    /// <summary><c>vertex</c>: a region, or <c>global</c>, the only place that has the newest models.</summary>
    public string Location { get; set; } = "global";

    /// <summary>How much <see cref="Model"/> thinks. Unset leaves it to the model. Older models refuse a level.</summary>
    public AiThinkingLevel? ThinkingLevel { get; set; }

    /// <summary>What people may choose besides <see cref="Model"/>. An entry with its ID gives it a name and weights.</summary>
    public List<AiModelOption> Models { get; set; } = [];

    public bool Enabled => Provider != AiProvider.None;
}

/// <summary>An entry of <c>Ai:Models</c>. The weights say how many <c>ai_tokens</c> a token of this model counts as.</summary>
public sealed class AiModelOption
{
    public string Id { get; set; } = "";

    /// <summary>What people see. Unset: <c>gemini-4-neon</c> is "Gemini 4 Neon".</summary>
    public string? Name { get; set; }

    /// <summary>For input, and what people see as the model's cost. Unset: 1.</summary>
    public decimal? UsageMultiplier { get; set; }

    /// <summary>For output, thinking included. Unset: <see cref="UsageMultiplier"/>.</summary>
    public decimal? OutputMultiplier { get; set; }

    /// <summary>For input that the provider had in its cache. Unset: <see cref="UsageMultiplier"/>.</summary>
    public decimal? CachedInputMultiplier { get; set; }

    public AiThinkingLevel? ThinkingLevel { get; set; }
}

/// <summary>Stops the start when a setting is missing, or would send the app's credentials somewhere else.</summary>
internal sealed partial class AiOptionsValidator : IValidateOptions<AiOptions>
{
    internal const int MaxModels = 10;
    private const int MaxNameLength = 60;
    private const decimal MaxMultiplier = 1000;

    public ValidateOptionsResult Validate(string? name, AiOptions options)
    {
        var problems = new List<string>();
        if (options.Enabled) problems.AddRange(FindInProvider(options));
        var primary = string.IsNullOrWhiteSpace(options.Model) ? AiOptions.DefaultGeminiModel : options.Model.Trim();
        if (options.Models.Select(model => model.Id.Trim()).Append(primary).Distinct(StringComparer.OrdinalIgnoreCase).Count() > MaxModels)
            problems.Add($"Ai:Models lists at most {MaxModels} models, including the default.");
        problems.AddRange(options.Models.SelectMany(FindInModel));
        problems.AddRange(options.Models.GroupBy(model => model.Id.Trim(), StringComparer.OrdinalIgnoreCase).Where(same => same.Count() > 1).Select(same => $"Ai:Models lists {same.Key} twice."));
        return problems.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(problems);
    }

    private static IEnumerable<string> FindInProvider(AiOptions options)
    {
        var provider = $"when Ai:Provider is '{options.Provider.ToString().ToLowerInvariant()}'";
        if (options.Provider is AiProvider.Gemini or AiProvider.Anthropic && string.IsNullOrWhiteSpace(options.ApiKey))
            yield return $"Ai:ApiKey is required {provider}.";
        if (options.Provider is AiProvider.OpenAI or AiProvider.Anthropic && string.IsNullOrWhiteSpace(options.Model))
            yield return $"Ai:Model is required {provider}.";
        else if (!string.IsNullOrEmpty(options.Model) && !ModelId().IsMatch(options.Model.Trim()))
            yield return "Ai:Model must be a model ID.";

        if (options.Provider == AiProvider.Vertex)
        {
            if (!Project().IsMatch(options.ProjectId ?? "")) yield return $"Ai:ProjectId must be a Google Cloud project {provider}.";
            if (!Place().IsMatch(options.Location)) yield return "Ai:Location must be global or a Google Cloud region.";
        }
        if (options.Provider == AiProvider.OpenAI && string.IsNullOrWhiteSpace(options.BaseUrl))
            yield return $"Ai:BaseUrl is required {provider}.";
        else if (!string.IsNullOrWhiteSpace(options.BaseUrl) &&
                 !(Uri.TryCreate(options.BaseUrl, UriKind.Absolute, out var url) && url.Scheme is "http" or "https" && url.UserInfo + url.Query + url.Fragment == ""))
            yield return "Ai:BaseUrl must be an http(s) address without a user, query or fragment.";
    }

    private static IEnumerable<string> FindInModel(AiModelOption model, int index)
    {
        if (!ModelId().IsMatch(model.Id.Trim())) yield return $"Ai:Models:{index}:Id must be a model ID.";
        if (model.Name?.Trim().Length > MaxNameLength) yield return $"Ai:Models:{index}:Name has at most {MaxNameLength} characters.";
        foreach (var weight in new[] { model.UsageMultiplier, model.OutputMultiplier, model.CachedInputMultiplier })
            if (weight is <= 0 or > MaxMultiplier) yield return $"Ai:Models:{index} has a multiplier that isn't above 0 and at most {MaxMultiplier}.";
    }

    [GeneratedRegex(@"\A[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}\z")]
    private static partial Regex ModelId();

    [GeneratedRegex(@"\A([a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{1,20})\z")]
    private static partial Regex Project();

    [GeneratedRegex(@"\A[a-z][a-z0-9-]{0,49}\z")]
    private static partial Regex Place();
}
