using System.Text;
using System.Threading.Channels;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Measurement;

/// <summary>
/// Sends the counted actions to Google, one after the other. Nothing waits for it, and nothing is tried twice: what is too
/// much or too old is dropped.
/// </summary>
internal sealed class MeasurementWorker(
    IOptions<MeasurementOptions> options, AppInstance app, IHttpClientFactory http, TimeProvider clock, ILogger<MeasurementWorker> logger) : BackgroundService
{
    private const int MaxChoice = 512;

    private readonly Channel<(Visit Visit, string Action)> _queue = Channel.CreateBounded<(Visit, string)>(64);

    private MeasurementOptions Settings => options.Value;

    private long Now => clock.GetUtcNow().ToUnixTimeSeconds();

    /// <summary>The visit of a person who does something in the app's own page, or null when it isn't to be counted.</summary>
    public Visit? Find(HttpContext http)
    {
        var request = http.Request;
        return Settings.Ready && IsHere(request) && request.Headers["Sec-Fetch-Site"] == "same-origin" && !Visit.IsRefused(request) &&
               http.User.Identity?.IsAuthenticated == true && http.User.AgentId() is null
            ? Visit.Read(request, Settings.MeasurementId, Now)
            : null;
    }

    public void CountOnSuccess(HttpContext http, Visit visit, string action)
    {
        var response = http.Response;
        if (response.HasStarted) return;
        if (visit.First)
            response.OnStarting(() =>
            {
                if (IsSuccess() && visit.ChoiceUntil > Now) visit.MarkCounted(response, Settings.MeasurementId);
                return Task.CompletedTask;
            });
        response.OnCompleted(() =>
        {
            if (IsSuccess()) _queue.Writer.TryWrite((visit, action));
            return Task.CompletedTask;
        });

        bool IsSuccess() => response.StatusCode is 200 or 201 or 204;
    }

    /// <summary>
    /// Takes the choice from the website. An empty body takes it back, which also works after measuring was turned off.
    /// </summary>
    public async Task<IResult> ReceiveAsync(HttpContext http)
    {
        var (request, response) = (http.Request, http.Response);
        response.Headers.CacheControl = "private, no-store";
        response.Headers.Append("Vary", "Origin");
        if (!http.IsWebsiteChoice() || !IsHere(request)) return Results.StatusCode(403);
        response.Headers.AccessControlAllowOrigin = Settings.Website;
        response.Headers.AccessControlAllowCredentials = "true";

        var body = new byte[MaxChoice + 1];
        var length = await request.Body.ReadAtLeastAsync(body, body.Length, throwOnEndOfStream: false, http.RequestAborted);
        if (length > MaxChoice) return Results.StatusCode(413);
        if (length == 0)
        {
            Visit.Forget(response);
            return Results.NoContent();
        }
        if (!Settings.Ready || Visit.IsRefused(request)) return Results.StatusCode(403);
        if (!request.HasFormContentType) return Results.StatusCode(415);
        var form = QueryHelpers.ParseQuery(Encoding.UTF8.GetString(body, 0, length));
        if (form.Count != 2 || form.GetValueOrDefault("consent") is not [{ } choice] || form.GetValueOrDefault("context") is not [{ } context] ||
            Visit.Parse(Settings.MeasurementId, Now, choice, context) is not { } visit)
            return Results.StatusCode(400);
        visit.Store(response, choice, context);
        return Results.NoContent();
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (Settings.Enabled && !Settings.Ready) logger.LogWarning("Analytics:Enabled is on without a valid Analytics:ApiSecret, so nothing is measured");
        if (!Settings.Ready) return;
        await foreach (var (visit, action) in _queue.Reader.ReadAllAsync(stoppingToken))
        {
            if (visit.Until <= Now) continue;
            try
            {
                using var client = http.CreateClient(MeasurementSetup.HttpClientName);
                using var message = visit.Message(Settings, app.Id, action);
                using var response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogDebug("Google Analytics didn't take an action: {Reason}", ex.GetType().Name);
            }
        }
    }

    private bool IsHere(HttpRequest request) => request.IsHttps && $"https://{request.Host.Value}" == app.PublicUrl;
}
