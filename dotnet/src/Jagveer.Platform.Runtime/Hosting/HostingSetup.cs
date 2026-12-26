using System.Data;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Console;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;

namespace Jagveer.Platform.Runtime.Hosting;

public static class HostingSetup
{
    /// <summary>What a server needs behind a proxy and in a cluster: the client's address, https only, health checks, and logs that a log service reads.</summary>
    /// <typeparam name="TContext">Any context: they all use the same database.</typeparam>
    public static IServiceCollection AddHosting<TContext>(this IServiceCollection services, IConfiguration configuration)
        where TContext : DbContext
    {
        services.AddOptions<ProxyOptions>().Bind(configuration.GetSection(ProxyOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<ProxyOptions>, ProxyOptionsValidator>());
        services.AddSingleton<IConfigureOptions<ForwardedHeadersOptions>, ConfigureForwardedHeaders>();
        services.AddHsts(options =>
        {
            options.MaxAge = TimeSpan.FromDays(365);
            options.IncludeSubDomains = true;
        });
        services.AddHealthChecks().AddCheck<DatabaseCheck<TContext>>("database");
        services.AddLogging(logging => logging.AddConsoleFormatter<LogLines, ConsoleFormatterOptions>());
        services.AddSingleton<IPostConfigureOptions<ConsoleLoggerOptions>, ChooseLogLines>();
        return services;
    }

    /// <summary>The first call of the pipeline, before <c>UseProblems()</c>.</summary>
    public static IApplicationBuilder UseHosting(this WebApplication app)
    {
        app.UseForwardedHeaders();
        if (!app.Environment.IsDevelopment()) app.UseHsts();
        return app.Use((context, next) =>
        {
            // What programs ask for. An app's other addresses are pages and files, which set their own headers.
            var path = context.Request.Path;
            if (!path.StartsWithSegments("/api") && !path.StartsWithSegments("/mcp") && !path.StartsWithSegments("/.well-known"))
                return next(context);
            // At the last moment: a problem clears what was set before it.
            context.Response.OnStarting(() =>
            {
                var headers = context.Response.Headers;
                headers.XContentTypeOptions = "nosniff";
                // A page made for other sites says in its own policy who may frame it.
                if (!headers.ContentSecurityPolicy.ToString().Contains("frame-ancestors", StringComparison.Ordinal))
                    headers.XFrameOptions = "DENY";
                // An endpoint whose answer may be kept says so.
                if (StringValues.IsNullOrEmpty(headers.CacheControl)) headers.CacheControl = "no-store";
                return Task.CompletedTask;
            });
            return next(context);
        });
    }

    /// <summary>
    /// <c>/health/live</c>: the process answers. <c>/health/ready</c>: it reaches the database too. They answer a word, and
    /// the reason is in the log. No proxy should pass them on to the public.
    /// </summary>
    public static void MapHealth(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
        endpoints.MapHealthChecks("/health/ready");
    }

    private sealed class DatabaseCheck<TContext>(TContext db) : IHealthCheck where TContext : DbContext
    {
        public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
        {
            // The connection itself, without the context's retries: a probe asks again soon.
            var connection = db.Database.GetDbConnection();
            if (connection.State != ConnectionState.Open) await connection.OpenAsync(cancellationToken);
            return HealthCheckResult.Healthy();
        }
    }
}
