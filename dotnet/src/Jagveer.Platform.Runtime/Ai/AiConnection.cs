using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>The provider refused the request, or the app couldn't sign in to it. Nothing ran, so nothing is charged.</summary>
public sealed class AiRefusedException(string message, HttpStatusCode? status = null, Exception? inner = null)
    : HttpRequestException(message, inner, status);

/// <summary>
/// Sends the provider of <c>Ai:Provider</c> a request in its own format. For what <see cref="IAiClient"/> can't do, such as a
/// conversation with tools.
/// </summary>
public sealed class AiConnection(HttpClient http, IOptions<AiOptions> settings, IGoogleAccess google)
{
    internal const int MaxAnswerBytes = 8 * 1024 * 1024;

    // 2026-10-21 is the first that has no sampling settings.
    private const string AnthropicVersion = "2026-10-21";

    /// <summary>Other scripts stay readable, and cost fewer tokens than escapes.</summary>
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly AiOptions _options = settings.Value;

    public AiProvider Provider => _options.Provider;

    /// <summary>Whether the provider speaks Gemini's <c>generateContent</c>.</summary>
    public bool IsGoogle => Provider is AiProvider.Gemini or AiProvider.Vertex;

    /// <param name="body">
    /// For Google a <c>generateContent</c> request, for the others one that names the model itself. Properties are written in
    /// camel case as they are, and those that are null left out.
    /// </param>
    /// <returns>The answer. <see cref="AiUsage.Read"/> has what it used.</returns>
    /// <exception cref="AiRefusedException">Nothing ran, so nothing is charged.</exception>
    /// <exception cref="HttpRequestException">Nobody knows whether it ran.</exception>
    public async Task<JsonElement> SendAsync(AiModel model, object body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, AddressOf(model)) { Content = JsonContent.Create(body, options: Json) };
        await SignInAsync(request, ct);
        using var response = await http.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode) throw await ReadRefusalAsync(response, ct);
        try
        {
            return await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        }
        catch (JsonException ex)
        {
            throw new HttpRequestException("The AI provider's answer isn't JSON.", ex, response.StatusCode);
        }
    }

    internal Uri AddressOf(AiModel model) => new(Provider switch
    {
        AiProvider.Gemini => $"https://generativelanguage.googleapis.com/v1beta/models/{Uri.EscapeDataString(model.Id)}:generateContent",
        AiProvider.Vertex => $"{GoogleModels(_options)}/{Uri.EscapeDataString(model.Id)}:generateContent",
        AiProvider.OpenAI => $"{_options.BaseUrl!.TrimEnd('/')}/chat/completions",
        AiProvider.Anthropic => $"{(string.IsNullOrWhiteSpace(_options.BaseUrl) ? "https://api.anthropic.com/v1" : _options.BaseUrl).TrimEnd('/')}/messages",
        _ => throw new FeatureDisabledException("ai")
    });

    /// <summary>Where Google Cloud has its models, for a request that isn't <c>generateContent</c>, such as embeddings.</summary>
    public static string GoogleModels(AiOptions options) =>
        $"https://{(options.Location == "global" ? "" : options.Location + "-")}aiplatform.googleapis.com/v1/projects/{options.ProjectId}" +
        $"/locations/{options.Location}/publishers/google/models";

    private async Task SignInAsync(HttpRequestMessage request, CancellationToken ct)
    {
        switch (Provider)
        {
            case AiProvider.Vertex:
                try
                {
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await google.GetTokenAsync(ct));
                }
                catch (Exception ex) when (!ct.IsCancellationRequested)
                {
                    throw new AiRefusedException("The app couldn't sign in to Google Cloud.", inner: ex);
                }
                break;
            case AiProvider.Gemini:
                request.Headers.Add("x-goog-api-key", _options.ApiKey);
                break;
            case AiProvider.Anthropic:
                request.Headers.Add("x-api-key", _options.ApiKey);
                request.Headers.Add("anthropic-version", AnthropicVersion);
                break;
            case AiProvider.OpenAI when !string.IsNullOrWhiteSpace(_options.ApiKey):
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);
                break;
        }
    }

    private async Task<HttpRequestException> ReadRefusalAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var message = $"The AI provider '{Provider.ToString().ToLowerInvariant()}' answered {(int)response.StatusCode}.";
        if (ReadReason(await response.Content.ReadAsStringAsync(ct)) is { Length: > 0 } reason) message += " " + reason;
        return (int)response.StatusCode is >= 400 and < 500
            ? new AiRefusedException(message, response.StatusCode)
            : new HttpRequestException(message, null, response.StatusCode);
    }

    /// <summary>
    /// The provider's own words, for the log. Google also names the quota and when to try again, which tells a limit per minute
    /// from one per day.
    /// </summary>
    private static string ReadReason(string body)
    {
        try
        {
            var error = JsonSerializer.Deserialize<JsonElement>(body);
            if (error.ValueKind == JsonValueKind.Array) error = error[0];
            error = error.GetProperty("error");
            var details = error.TryGetProperty("details", out var list) && list.ValueKind == JsonValueKind.Array ? list.EnumerateArray().ToList() : [];
            var quotas = details.Where(x => x.TryGetProperty("violations", out _)).SelectMany(x => x.GetProperty("violations").EnumerateArray())
                .Where(x => x.TryGetProperty("quotaId", out _)).Select(x => $"Quota {x.GetProperty("quotaId")}.");
            var delays = details.Where(x => x.TryGetProperty("retryDelay", out _)).Select(x => $"Retry in {x.GetProperty("retryDelay")}.");
            return Cut(string.Join(' ', [error.GetProperty("message").ToString(), .. quotas.Concat(delays).Distinct()]));
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or IndexOutOfRangeException)
        {
            return Cut(body);
        }
    }

    private static string Cut(string text) => text.Length <= 500 ? text.Trim() : text[..500].Trim() + "…";
}
