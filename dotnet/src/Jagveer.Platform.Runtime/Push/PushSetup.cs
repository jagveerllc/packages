using System.Security.Claims;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Jagveer.Platform.Runtime.Push;

public static class PushSetup
{
    /// <summary>
    /// Adds <see cref="IPush"/>, which does nothing until an operator sets <c>Features:push</c>. The context needs
    /// <see cref="PushTables.AddPushTables"/>, and the app needs <c>AddOutbound</c>, <c>AddAppSecret</c> and <c>AddAccounts</c>.
    /// </summary>
    public static IServiceCollection AddPush<TContext>(this IServiceCollection services) where TContext : DbContext
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddScoped<Push<TContext>>();
        services.TryAddScoped<IPush>(provider => provider.GetRequiredService<Push<TContext>>());
        services.TryAddScoped<IPushDevices>(provider => provider.GetRequiredService<Push<TContext>>());
        return services;
    }

    /// <summary>Sends the entries. In the process that has the other background work.</summary>
    public static IServiceCollection AddPushWorker<TContext>(this IServiceCollection services) where TContext : DbContext =>
        services.AddPush<TContext>().AddHostedService<PushWorker<TContext>>();

    /// <summary>
    /// <c>/api/push</c>, which the notifications page of <c>@jagveerllc/platform/notifications</c> calls. Only for people who are
    /// signed in, not for their API keys and assistants.
    /// </summary>
    public static RouteGroupBuilder MapPush(this IEndpointRouteBuilder app)
    {
        var push = app.MapGroup("/api/push").RequireAuthorization().WithTags("Push");
        push.MapGet("", (IPushDevices devices) => new { devices.Key }).RequireInstanceFeature(Push<DbContext>.Feature);
        push.MapPut("", async (PushSubscription body, ClaimsPrincipal user, IPushDevices devices, CancellationToken ct) =>
        {
            await devices.AddAsync(user.FindFirstValue("sub")!, body, ct);
            return Results.NoContent();
        }).RequireInstanceFeature(Push<DbContext>.Feature).LimitSensitive();
        // In the body, because the address is a secret and an address in a request ends up in logs.
        push.MapDelete("", async ([FromBody] PushSubscription body, ClaimsPrincipal user, IPushDevices devices, CancellationToken ct) =>
        {
            await devices.RemoveAsync(user.FindFirstValue("sub")!, body.Endpoint, ct);
            return Results.NoContent();
        });
        return push;
    }
}
