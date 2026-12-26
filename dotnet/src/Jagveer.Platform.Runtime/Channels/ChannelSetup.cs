using System.Diagnostics.CodeAnalysis;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Jagveer.Platform.Runtime.Channels;

/// <summary>What a channel is for.</summary>
/// <param name="Id">Of the workspace, project or agent it belongs to.</param>
/// <param name="Name">What people call that, for the test post.</param>
/// <param name="Events">Everything that can be posted about it.</param>
public sealed record ChannelOwner(Guid Id, string Name, IReadOnlyCollection<string> Events);

/// <summary>Finds the owner that a request is about, for <see cref="ChannelSetup.MapChannel{TAccess}"/>.</summary>
public interface IChannelAccess
{
    /// <summary>
    /// The owner in the route, once it is sure that this person may decide where its events go. Otherwise it throws, as
    /// every operation of the app does: 404 for what they may not know about, 403 without the role.
    /// </summary>
    Task<ChannelOwner> RequireAsync(HttpContext http, CancellationToken ct);
}

public static class ChannelSetup
{
    /// <summary>
    /// Adds <see cref="IChannels"/>. The context needs <see cref="ChannelTables.AddChannelTables"/>, and the app needs
    /// <c>AddOutbound</c> and <c>AddAppSecret</c>.
    /// </summary>
    public static IServiceCollection AddChannels<TContext>(this IServiceCollection services) where TContext : DbContext
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddScoped<Channels<TContext>>();
        services.TryAddScoped<IChannels>(provider => provider.GetRequiredService<Channels<TContext>>());
        services.TryAddScoped<IChannelRoutes, ChannelRoutes<TContext>>();
        return services;
    }

    /// <summary>Sends the posts. In the process that has the other background work.</summary>
    public static IServiceCollection AddChannelWorker<TContext>(this IServiceCollection services) where TContext : DbContext =>
        services.AddChannels<TContext>().AddHostedService<ChannelWorker<TContext>>();

    /// <summary>
    /// What <c>&lt;app-channel-card&gt;</c> of <c>@jagveerllc/platform/channels</c> calls, under one address for each owner such as
    /// <c>/api/workspaces/{slug}/channel</c>. Only for people who are signed in, not for their API keys and assistants.
    /// </summary>
    public static RouteGroupBuilder MapChannel<TAccess>(this IEndpointRouteBuilder app, [StringSyntax("Route")] string route) where TAccess : class, IChannelAccess
    {
        var channel = app.MapGroup(route).RequireAuthorization().WithTags("Channels");
        channel.MapGet("", (HttpContext http, IChannelRoutes routes, CancellationToken ct) => For(http, owner => routes.ReadAsync(owner, ct), ct));
        channel.MapPut("", (HttpContext http, ChannelChange body, IChannelRoutes routes, CancellationToken ct) =>
            For(http, owner => routes.SaveAsync(owner, body, ct), ct)).LimitSensitive();
        channel.MapDelete("", (HttpContext http, IChannelRoutes routes, CancellationToken ct) => For(http, owner => routes.RemoveAsync(owner, ct), ct));
        channel.MapPost("/secret", (HttpContext http, IChannelRoutes routes, CancellationToken ct) =>
            For(http, owner => routes.RenewSecretAsync(owner, ct), ct)).LimitSensitive();
        channel.MapPost("/test", (HttpContext http, IChannelRoutes routes, CancellationToken ct) => For(http, owner => routes.TestAsync(owner, ct), ct)).LimitSensitive();
        return channel;

        static async Task<IResult> For(HttpContext http, Func<ChannelOwner, Task<IResult>> then, CancellationToken ct) =>
            await then(await ActivatorUtilities.GetServiceOrCreateInstance<TAccess>(http.RequestServices).RequireAsync(http, ct));
    }
}
