using System.Text.RegularExpressions;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Measurement;

/// <summary>
/// Counts what people do in the app, for those who accepted Google Analytics on the installation's website. It is off unless
/// the <c>Analytics</c> settings turn it on. Google gets the fixed name of the action and the random numbers of the visit, and
/// never who did it, where or with what.
/// </summary>
public static class MeasurementSetup
{
    internal const string HttpClientName = "analytics";

    /// <summary><c>AddAccounts</c> calls it.</summary>
    internal static IServiceCollection AddMeasurement(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<MeasurementOptions>().Bind(configuration.GetSection(MeasurementOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<MeasurementOptions>, MeasurementOptionsValidator>());
        services.AddHttpClient(HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(3))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, ActivityHeadersPropagator = null })
            .RemoveAllLoggers(); // They log whole addresses, and this one has the secret.
        services.AddSingleton<MeasurementWorker>();
        return services.AddHostedService(provider => provider.GetRequiredService<MeasurementWorker>());
    }

    /// <summary>
    /// <c>POST /api/measurement/consent</c>, with which the website passes on what a person chose there. <c>MapConfig</c> calls it.
    /// </summary>
    internal static void MapMeasurement(this IEndpointRouteBuilder endpoints, MeasurementOptions settings)
    {
        if (settings.Website.Length == 0) return;
        endpoints.MapPost("/api/measurement/consent", (HttpContext http, MeasurementWorker worker) => worker.ReceiveAsync(http))
            .AllowAnonymous().Limit("measurement-consent", 60).WithMetadata(new WebsiteChoice(settings.Website)).ExcludeFromDescription();
    }

    /// <summary>
    /// <c>POST /api/measurement/{action}</c> for each action that only the browser sees, such as a song that plays.
    /// <c>BrowserActions</c> of <c>@jagveerllc/platform/measurement</c> calls them.
    /// </summary>
    /// <param name="actions">Their names, such as <c>music_played</c>.</param>
    public static void MapBrowserActions(this IEndpointRouteBuilder endpoints, params string[] actions)
    {
        foreach (var action in actions)
            endpoints.MapPost("/api/measurement/" + action, () => Results.NoContent())
                .MeasureOnSuccess(action).RequireAuthorization().Limit("measurement", 30).ExcludeFromDescription();
    }

    /// <summary>Counts the action when the endpoint answers 200, 201 or 204 to a person in their browser.</summary>
    /// <param name="action">A fixed name, such as <c>story_published</c>: small letters, digits and <c>_</c>.</param>
    /// <param name="when">Whether this answer is the action, from the endpoint's result and its arguments.</param>
    public static RouteHandlerBuilder MeasureOnSuccess(this RouteHandlerBuilder endpoint, string action, Func<object?, IList<object?>, bool>? when = null)
    {
        if (!Regex.IsMatch(action, @"\A[a-z][a-z0-9_]{0,39}\z")) throw new ArgumentException("The name of an action is like story_published.", nameof(action));
        return endpoint.AddEndpointFilter(async (context, next) =>
        {
            var result = await next(context);
            var worker = context.HttpContext.RequestServices.GetRequiredService<MeasurementWorker>();
            if (worker.Find(context.HttpContext) is { } visit && when?.Invoke(result is IValueHttpResult answer ? answer.Value : result, context.Arguments) != false)
                worker.CountOnSuccess(context.HttpContext, visit, action);
            return result;
        });
    }

    /// <summary>
    /// Whether the request is a person's choice about analytics, sent by the installation's own website. An app that refuses
    /// requests from other origins lets this one through.
    /// </summary>
    public static bool IsWebsiteChoice(this HttpContext context) =>
        context.GetEndpoint()?.Metadata.GetMetadata<WebsiteChoice>()?.IsFrom(context.Request) == true;
}

/// <summary>
/// The one endpoint that takes a request with cookies from another origin. A sibling of the website, such as the address
/// of somebody's game, can't choose for people.
/// </summary>
internal sealed record WebsiteChoice(string Website)
{
    public bool IsFrom(HttpRequest request) =>
        request.IsHttps && request.Headers.Origin == Website && request.Headers["Sec-Fetch-Site"] == "same-site" && request.Headers["Sec-Fetch-Mode"] == "cors";
}
