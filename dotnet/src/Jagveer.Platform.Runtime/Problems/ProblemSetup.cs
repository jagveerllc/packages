using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Problems;

/// <summary>How an app's own exceptions, or those of a library only it uses, become problems.</summary>
public sealed class ProblemOptions
{
    private readonly List<Func<Exception, ProblemException?>> _maps = [];

    public ProblemOptions Map<TException>(Func<TException, ProblemException> problem) where TException : Exception
    {
        _maps.Add(exception => exception is TException match ? problem(match) : null);
        return this;
    }

    internal ProblemException? Find(Exception exception) =>
        _maps.Select(map => map(exception)).FirstOrDefault(problem => problem is not null);
}

public static class ProblemSetup
{
    /// <summary>One shape for every refusal and failure, the framework's own answers included.</summary>
    public static IServiceCollection AddProblems(this IServiceCollection services, Action<ProblemOptions>? configure = null)
    {
        services.Configure(configure ?? (_ => { }));
        // Otherwise only development says which member of a body is wrong.
        services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);
        // Two readers of the same body could take a different one of two members with one name.
        services.ConfigureHttpJsonOptions(options => options.SerializerOptions.AllowDuplicateProperties = false);
        return services.AddProblemDetails(options => options.CustomizeProblemDetails = context => Complete(context.ProblemDetails));
    }

    /// <summary>First in the pipeline, right after forwarded headers.</summary>
    public static IApplicationBuilder UseProblems(this IApplicationBuilder app) =>
        app.UseMiddleware<ProblemMiddleware>().UseStatusCodePages();

    /// <summary>For an endpoint that answers a refusal without throwing it.</summary>
    public static IResult ToResult(this ProblemException problem, AccountLinks? links = null) => ProblemMiddleware.ToResult(problem, links);

    private static void Complete(ProblemDetails problem)
    {
        var status = problem.Status ?? StatusCodes.Status500InternalServerError;
        if (string.IsNullOrEmpty(problem.Type) || problem.Type.StartsWith("https://", StringComparison.Ordinal))
        {
            problem.Type = ProblemCodes.ForStatus(status);
            problem.Title = ProblemCodes.Title(status);
        }
        problem.Detail ??= ProblemCodes.Detail(status);
        problem.Extensions.TryAdd("code", problem.Type);
    }
}
