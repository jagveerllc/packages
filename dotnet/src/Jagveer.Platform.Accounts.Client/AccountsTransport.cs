using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// Sends an app's requests to Accounts' service API. The host creates the HTTP clients: without redirects or cookies and
/// with a limit on the response size. A rejected token is replaced once, and an answer that says when to try again is
/// tried once more. No answer at all is an <see cref="AccountsUnavailableException"/>.
/// </summary>
public sealed class AccountsTransport(
    Func<HttpClient> createClient, string apiUrl, IServiceTokens tokens, TimeSpan timeout, TimeProvider clock)
{
    /// <summary>The longest wait for a second try.</summary>
    public static readonly TimeSpan MaxRetryAfter = TimeSpan.FromSeconds(2);

    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { AllowDuplicateProperties = false };

    /// <summary>For answers that decide what is deleted: names and numbers exactly as documented.</summary>
    internal static readonly JsonSerializerOptions Strict = new(Json)
    {
        PropertyNameCaseInsensitive = false,
        NumberHandling = JsonNumberHandling.Strict
    };

    private readonly Uri _root = Root(apiUrl);

    /// <summary>
    /// The answer to a request, which the caller disposes. <paramref name="path"/> starts with <c>v1/</c>, and values in
    /// it are already escaped.
    /// </summary>
    public async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body, CancellationToken ct)
    {
        var url = Resolve(path);
        try
        {
            return await SendAsync(method, url, body, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException || ex is OperationCanceledException && !ct.IsCancellationRequested)
        {
            throw new AccountsUnavailableException(ex);
        }
    }

    /// <summary>
    /// The body of a successful answer. A refusal is thrown as <see cref="RefusalAsync"/> reads it, and a body that can't
    /// be read counts as no answer.
    /// </summary>
    public async Task<T> SendAsync<T>(HttpMethod method, string path, object? body, CancellationToken ct) where T : class
    {
        using var response = await SendAsync(method, path, body, ct);
        if (!response.IsSuccessStatusCode) throw await RefusalAsync(response, ct);
        return await ReadAsync<T>(response, Json, ct) ??
            throw new AccountsUnavailableException(new HttpRequestException("Accounts sent an unreadable answer.", null, response.StatusCode));
    }

    /// <summary>
    /// What Accounts refused, in its own words and with its links, to pass on to the person. A refusal of the app itself
    /// (its token, its role or the product it names) is a mistake in the setup, so it reads as unavailable.
    /// </summary>
    public static async Task<ProblemException> RefusalAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var refusal = await ReadRefusalAsync(response, ct);
        if (refusal is { Status: >= 400 and < 500, OfTheApp: false, Code.Length: > 0, Detail.Length: > 0 })
            return new ProblemException(refusal.Code, refusal.Status, refusal.Title ?? ProblemCodes.Title(refusal.Status), refusal.Detail)
            {
                Links = refusal.Links,
                LinkKeys = [.. refusal.Links.Keys]
            };
        return new AccountsUnavailableException(refusal.AsException());
    }

    internal static async Task<Refusal> ReadRefusalAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var problem = await ReadAsync<Problem>(response, Json, ct);
        var links = problem?.Links?.Where(link => !string.IsNullOrWhiteSpace(link.Value))
            .ToDictionary(link => link.Key, link => link.Value!, StringComparer.Ordinal);
        return new((int)response.StatusCode, problem?.Code ?? "", problem?.Title, problem?.Detail, links ?? []);
    }

    /// <summary>The body, or null when there is none or it isn't what was expected.</summary>
    internal static async Task<T?> ReadAsync<T>(HttpResponseMessage response, JsonSerializerOptions options, CancellationToken ct) where T : class
    {
        try
        {
            return response.Content.Headers.ContentLength == 0 ? null : await response.Content.ReadFromJsonAsync<T>(options, ct);
        }
        catch (Exception ex) when (ex is JsonException or NotSupportedException or InvalidOperationException)
        {
            return null;
        }
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, Uri url, object? body, CancellationToken ct)
    {
        var (refreshed, waited) = (false, false);
        while (true)
        {
            // Waiting for a token counts too: a slow token endpoint must not add its own timeout.
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
            deadline.CancelAfter(timeout);
            var token = await tokens.GetTokenAsync(deadline.Token);
            using var client = createClient();
            using var request = new HttpRequestMessage(method, url);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            if (body is not null) request.Content = JsonContent.Create(body, options: Json);

            var response = await client.SendAsync(request, deadline.Token);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                tokens.Invalidate(token);
                if (refreshed) return response;
                refreshed = true;
            }
            else if (response.StatusCode == HttpStatusCode.ServiceUnavailable && !waited &&
                (response.Headers.RetryAfter?.Delta ?? response.Headers.RetryAfter?.Date - clock.GetUtcNow()) is { } delay)
            {
                waited = true;
                if (delay > TimeSpan.Zero) await Task.Delay(delay < MaxRetryAfter ? delay : MaxRetryAfter, clock, ct);
            }
            else
            {
                return response;
            }
            response.Dispose();
        }
    }

    private Uri Resolve(string path)
    {
        if (path.StartsWith("v1/", StringComparison.Ordinal) && !path.Any(c => c is '\\' or '#' || char.IsControl(c)) &&
            new Uri(_root, path) is var url && new Uri(_root, "v1/").IsBaseOf(url))
            return url;
        throw new InvalidOperationException("Accounts' service API is under v1/.");
    }

    private static Uri Root(string apiUrl) =>
        Uri.TryCreate(apiUrl.TrimEnd('/') + "/", UriKind.Absolute, out var url) && url.Scheme is "http" or "https" &&
        url is { UserInfo: "", Query: "", Fragment: "" }
            ? url
            : throw new InvalidOperationException("The address of Accounts' service API must be an http or https URL.");

    private sealed record Problem(string? Code, string? Title, string? Detail, Dictionary<string, string?>? Links);
}

/// <summary>An answer of Accounts that isn't a success.</summary>
internal sealed record Refusal(int Status, string Code, string? Title, string? Detail, IReadOnlyDictionary<string, string> Links)
{
    /// <summary>Accounts refused the app, not the person: its token, or a product that isn't its own.</summary>
    public bool OfTheApp => Status == 401 || Status == 403 && Code is "" or "forbidden" or "unknown-client" or "product-mismatch";

    public HttpRequestException AsException()
    {
        var hint = OfTheApp ? " Check the app's service client and its secret." : "";
        return new($"Accounts answered {Status} {Code}.{hint}", null, (HttpStatusCode)Status);
    }
}
