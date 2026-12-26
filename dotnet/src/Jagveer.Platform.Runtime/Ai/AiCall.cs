using System.Diagnostics;
using System.Diagnostics.Metrics;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>
/// Measures one question, with the names of OpenTelemetry's conventions for generative AI. An app that exports telemetry adds the
/// source and the meter <c>Jagveer.Platform.Ai</c>. Never what was asked or answered.
/// </summary>
internal sealed class AiCall : IDisposable
{
    private const string Name = "Jagveer.Platform.Ai";

    private static readonly ActivitySource Source = new(Name);
    private static readonly Meter Meter = new(Name);
    private static readonly Histogram<double> Duration = Meter.CreateHistogram<double>("gen_ai.client.operation.duration", "s");
    private static readonly Histogram<long> Tokens = Meter.CreateHistogram<long>("gen_ai.client.token.usage", "{token}");

    private readonly long _start = Stopwatch.GetTimestamp();
    private readonly TagList _tags;
    private readonly Activity? _activity;

    public AiCall(AiProvider provider, AiModel model)
    {
        _tags = new()
        {
            { "gen_ai.operation.name", "chat" }, { "gen_ai.provider.name", provider.ToString().ToLowerInvariant() }, { "gen_ai.request.model", model.Id }
        };
        _activity = Source.StartActivity($"chat {model.Id}", ActivityKind.Client, default(ActivityContext), _tags);
    }

    public AiUsage? Usage { get; set; }

    public bool Succeeded { get; set; }

    public void Dispose()
    {
        var tags = _tags;
        if (!Succeeded) tags.Add("error.type", "failed");
        Duration.Record(Stopwatch.GetElapsedTime(_start).TotalSeconds, tags);
        if (Usage is { } usage)
        {
            Tokens.Record(usage.Input, [.. _tags, new("gen_ai.token.type", "input")]);
            Tokens.Record(usage.Output, [.. _tags, new("gen_ai.token.type", "output")]);
            _activity?.SetTag("gen_ai.usage.input_tokens", usage.Input).SetTag("gen_ai.usage.output_tokens", usage.Output);
        }
        if (!Succeeded) _activity?.SetStatus(ActivityStatusCode.Error);
        _activity?.Dispose();
    }
}
