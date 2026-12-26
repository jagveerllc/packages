using System.Data.Common;
using System.Globalization;
using System.Text.Json;
using FluentValidation;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Problems;

/// <summary>
/// Answers every exception with an RFC 9457 problem. A <see cref="ProblemException"/> says what it is, a failed validator
/// is 400 with <c>errors</c> per member, and anything the app didn't mean to say is a 500 whose message goes to the log only.
/// After the response has started the exception goes on to the server, which cuts the connection, so half a download never
/// looks complete. Only an <see cref="EventStream"/> can still say it, as an event.
/// </summary>
internal sealed class ProblemMiddleware(
    RequestDelegate next, IOptions<ProblemOptions> options, ILogger<ProblemMiddleware> logger, AccountLinks? links = null)
{
    private const int ClientClosed = 499;
    private const int MaxSentences = 5;

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (Exception ex) when (context.RequestAborted.IsCancellationRequested && ex is OperationCanceledException or IOException)
        {
            // The client went away. Nobody reads an answer.
            if (!context.Response.HasStarted) context.Response.StatusCode = ClientClosed;
        }
        catch (Exception ex) when (!context.Response.HasStarted || EventStream.IsOpen(context))
        {
            var problem = options.Value.Find(ex) ?? Describe(ex);
            Log(context, problem, ex);
            await WriteAsync(context, problem, ex as ValidationException);
        }
    }

    private void Log(HttpContext context, ProblemException problem, Exception exception)
    {
        // The route's pattern, never the address: an address can carry a secret or what someone searched for.
        var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "(no route)";
        if (problem.Status == StatusCodes.Status500InternalServerError)
            logger.LogError(exception, "{Method} {Route} failed", context.Request.Method, route);
        else if (problem.Status > StatusCodes.Status500InternalServerError)
            logger.LogWarning(exception, "{Method} {Route} answered {Status} {Code}", context.Request.Method, route, problem.Status, problem.Code);
        else
            logger.LogInformation("{Method} {Route} answered {Status} {Code}", context.Request.Method, route, problem.Status, problem.Code);
    }

    private Task WriteAsync(HttpContext context, ProblemException problem, ValidationException? validation)
    {
        var result = ToResult(problem, links, validation);
        if (context.Response.HasStarted) return EventStream.SendAsync(context, "problem", result.ProblemDetails);
        context.Response.Clear();
        if (problem.RetryAfter is { } wait)
            context.Response.Headers.RetryAfter = Math.Max(1, (long)Math.Ceiling(wait.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
        return result.ExecuteAsync(context);
    }

    internal static ProblemHttpResult ToResult(ProblemException problem, AccountLinks? links, ValidationException? validation = null)
    {
        var members = new Dictionary<string, object?>(problem.Extensions) { ["code"] = problem.Code };
        var pages = problem.LinkKeys.Union(problem.Links.Keys)
            .Select(key => (key, url: problem.Links.GetValueOrDefault(key) ?? links?.Find(key)))
            .Where(link => !string.IsNullOrWhiteSpace(link.url))
            .ToDictionary(link => link.key, link => link.url!);
        if (pages.Count > 0) members["links"] = pages;
        if (validation is not null)
            members["errors"] = validation.Errors.GroupBy(e => MemberName(e.PropertyName), StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).Distinct(StringComparer.Ordinal).ToArray(), StringComparer.Ordinal);
        return TypedResults.Problem(problem.Message, statusCode: problem.Status, title: problem.Title, type: problem.Code, extensions: members);
    }

    private static ProblemException Describe(Exception exception) => exception switch
    {
        ProblemException problem => problem,
        ValidationException validation => new RuleException(400, Sentences(validation)),
        BadHttpRequestException bad => Unreadable(bad),
        DbUpdateConcurrencyException => new RuleException(409),
        // A unique or foreign key, or two transactions that got in each other's way.
        _ when Database(exception) is "23505" or "23503" or "40001" or "40P01" => new RuleException(409),
        // Neither text nor JSON can hold it there.
        _ when Database(exception) is "22021" or "22P05" => new RuleException(400, "Text can't contain a null character."),
        HttpRequestException => new RuleException(502),
        TimeoutException or TaskCanceledException { InnerException: TimeoutException } => new RuleException(504),
        // The server is stopping, or something it waited for gave up.
        OperationCanceledException => new RuleException(503),
        _ => new RuleException(500)
    };

    /// <summary>
    /// The request didn't bind. The answer names the JSON member at fault. The serializer's own message, which names .NET
    /// types, isn't sent.
    /// </summary>
    private static ProblemException Unreadable(BadHttpRequestException exception)
    {
        if (exception.StatusCode != StatusCodes.Status400BadRequest) return new RuleException(exception.StatusCode);
        if (exception.InnerException is not JsonException json) return new RuleException(400);
        // A body that isn't JSON at all has a JsonException inside, and its path is only where reading stopped.
        if (json.InnerException is JsonException || json.Path is not { Length: > 2 } path || !path.StartsWith("$.", StringComparison.Ordinal))
            return new RuleException(400, "The request body isn't valid JSON for this address.");
        var member = path.Length <= 82 ? path[2..] : path[2..82] + "…";
        return new ProblemException(ProblemCodes.ForStatus(400), 400, ProblemCodes.Title(400),
            $"'{member}' isn't valid here. Check its name, type and format.")
        { Extensions = new Dictionary<string, object?> { ["member"] = member } };
    }

    /// <summary>PostgreSQL's code of what it refused, or null when it wasn't the database.</summary>
    private static string? Database(Exception? exception)
    {
        for (; exception is not null; exception = exception.InnerException)
            if (exception is DbException { SqlState: { } state }) return state;
        return null;
    }

    private static string Sentences(ValidationException exception)
    {
        var all = exception.Errors.Select(e => e.ErrorMessage.Trim()).Where(m => m.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        if (all.Count == 0) return ProblemCodes.Detail(400);
        var text = string.Join(' ', all.Take(MaxSentences).Select(m => m[^1] is '.' or '?' or '!' ? m : m + "."));
        return all.Count > MaxSentences ? $"{text} And {all.Count - MaxSentences} more." : text;
    }

    /// <summary><c>Query.Tags[0]</c> as the JSON names it: <c>query.tags[0]</c>.</summary>
    private static string MemberName(string? property) =>
        string.Join('.', (property ?? "").Split('.').Select(JsonNamingPolicy.CamelCase.ConvertName));
}
