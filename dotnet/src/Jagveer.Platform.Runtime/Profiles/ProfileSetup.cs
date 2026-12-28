using System.Security.Claims;
using FluentValidation;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.RateLimits;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Profiles;

public static class ProfileSetup
{
    /// <summary>
    /// People, Teams and agents with a handle, a profile, follows and blocks, which are the same in every app and live in
    /// Accounts. After <c>AddHandlers</c> and <c>AddAccounts</c>, in the process that answers people and in the one that runs
    /// <c>AddAccountsWorker</c>, which keeps the copies up to date.
    /// </summary>
    public static IServiceCollection AddProfiles<TContent>(this IServiceCollection services) where TContent : class, IPublicProfiles =>
        services.AddScoped<IPublicProfiles, TContent>()
            .AddSingleton<ProfileCopies>()
            .AddSingleton<ProfilePictures>()
            .AddScoped(provider => new ProfileDirectory(
                provider.GetRequiredService<AccountsDb>(), provider.GetRequiredService<IPublicProfiles>(), provider.GetRequiredService<ProfileCopies>()))
            .AddScoped<ProfileReports>()
            .AddScoped<IValidator<ListFollowsQuery>, ListFollowsQueryValidator>()
            .AddScoped<IRequestHandler<GetProfileQuery, ProfilePage>, ProfileQueryHandlers>()
            .AddScoped<IRequestHandler<ListFollowsQuery, ProfileList>, ProfileQueryHandlers>()
            .AddScoped<IRequestHandler<GetOwnProfileQuery, OwnProfile>, ProfileQueryHandlers>()
            .AddScoped<IRequestHandler<GetPictureQuery, byte[]>, ProfileQueryHandlers>()
            .AddScoped<IRequestHandler<SetFollowCommand>, FollowCommandHandlers>()
            .AddScoped<IRequestHandler<SetBlockCommand>, FollowCommandHandlers>();

    /// <summary>
    /// The routes behind <c>@jagveerllc/platform/profiles</c>, under <c>/api/profiles</c> and <c>/api/pictures</c>. Visitors may
    /// read them, unless the app adds to what this returns the rule that its own pages have, such as
    /// <c>RequireAuthorization()</c>. Pictures stay open: a browser loads them without signing in.
    /// </summary>
    public static RouteGroupBuilder MapProfiles(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/pictures/{picture}", async (string picture, HttpContext http, IMediator mediator, CancellationToken ct) =>
        {
            var data = await mediator.Send(new GetPictureQuery(picture), ct);
            http.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            http.Response.Headers.XContentTypeOptions = "nosniff";
            return Results.Bytes(data, "image/jpeg");
        }).AllowAnonymous().Limit("pictures", 3000).WithTags("Profiles");

        // For the whole group. Following and blocking have their own instead.
        var profiles = app.MapGroup("/api/profiles").Limit("profiles", 600).WithTags("Profiles");
        profiles.MapGet("/me", (ClaimsPrincipal user, IMediator mediator, CancellationToken ct) =>
            mediator.Send(new GetOwnProfileQuery(user.FindFirstValue("sub")!), ct)).RequireAuthorization(SignedIn);
        profiles.MapGet("/{handle}", async (string handle, ClaimsPrincipal user, ProfileDirectory directory, IMediator mediator, CancellationToken ct) =>
            await mediator.Send(new GetProfileQuery(await directory.FindIdAsync(user.FindFirstValue("sub"), ct), handle), ct));
        foreach (var followers in new[] { true, false })
            profiles.MapGet(followers ? "/{handle}/followers" : "/{handle}/following", async (
                string handle, string? cursor, int? limit, ClaimsPrincipal user, ProfileDirectory directory, IMediator mediator, CancellationToken ct) =>
                await mediator.Send(new ListFollowsQuery(
                    await directory.FindIdAsync(user.FindFirstValue("sub"), ct), handle, followers, cursor, limit ?? 50), ct));
        foreach (var on in new[] { true, false })
        {
            Map("follow", (me, handle) => new SetFollowCommand(me, handle, on));
            Map("block", (me, handle) => new SetBlockCommand(me, handle, on));

            void Map(string what, Func<string, string, IRequest> command) =>
                profiles.MapMethods("/{handle}/" + what, [on ? "PUT" : "DELETE"], async (
                    string handle, ClaimsPrincipal user, ProfileDirectory directory, IMediator mediator, CancellationToken ct) =>
                {
                    await mediator.Send(command(await directory.RequireIdAsync(user.FindFirstValue("sub")!, ct), handle), ct);
                    return Results.NoContent();
                }).RequireAuthorization(SignedIn).Limit("follows", 60);
        }
        return profiles;

        // Said in full: without a policy of its own the route would have only the app's, which may let visitors in.
        static void SignedIn(AuthorizationPolicyBuilder policy) => policy.RequireAuthenticatedUser();
    }
}
