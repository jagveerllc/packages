using System.Security.Claims;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Profiles;
using Jagveer.Platform.Runtime.RateLimits;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>What has to be true about the caller before any endpoint runs.</summary>
internal sealed class SignInMiddleware(
    RequestDelegate next, AppInstance app, AgentLimits limits, IMemoryCache cache, ILogger<SignInMiddleware> logger)
{
    /// <summary>How long this server remembers that it stored someone's workspaces. Then it stores the same again.</summary>
    private static readonly TimeSpan Remember = TimeSpan.FromMinutes(30);

    public async Task InvokeAsync(HttpContext context)
    {
        var access = context.GetEndpoint()?.Metadata.GetMetadata<AgentAccess>();
        if (context.User is { Identity.IsAuthenticated: true } user)
        {
            var sub = user.FindFirstValue("sub");
            // Their token lives a few minutes longer than their account, and a key could live for years.
            if (sub is not null && await context.RequestServices.GetRequiredService<IDeletedAccounts>().ContainsAsync(sub, context.RequestAborted))
                throw new AccountDeletedException();
            if (user.AgentId() is { } agent)
            {
                limits.Take(agent, sub);
                // An endpoint without a route is the router's own refusal, such as 405 for GET /mcp: a client that asks there
                // for a stream takes only 405 as "there is none".
                if (context.GetEndpoint() is null or RouteEndpoint) access.Require(user);
                // A key brings no list of workspaces, and its person may never come back.
                if (sub is not null && user.IsKey())
                    await context.RequestServices.GetRequiredService<WorkspaceRefresh>().RefreshAsync(sub, context.RequestAborted);
                // Nobody may keep an answer for longer than the key works.
                context.Response.OnStarting(() =>
                {
                    context.Response.Headers.CacheControl = "private, no-store";
                    return Task.CompletedTask;
                });
            }
            else if (access is { People: false })
            {
                // A person's own token at an address for assistants: say how to connect.
                await context.ChallengeAsync();
                return;
            }
            else if (NeedsSignIn(context.GetEndpoint())) await SaveAsync(context, user);
            await FollowAsync(context);
        }
        await next(context);
    }

    private static bool NeedsSignIn(Endpoint? endpoint) =>
        endpoint?.Metadata.GetMetadata<IAuthorizeData>() is not null && endpoint.Metadata.GetMetadata<IAllowAnonymous>() is null;

    /// <summary>
    /// A workspace's address changes with its handle. Pages that are open, links in emails and keys go on using the former one,
    /// so every endpoint gets the one that the workspace has now.
    /// </summary>
    private static async Task FollowAsync(HttpContext context)
    {
        const string route = "slug";
        if (context.GetEndpoint() is RouteEndpoint { RoutePattern.RawText: { } pattern } &&
            pattern.TrimStart('/').StartsWith($"api/workspaces/{{{route}}}", StringComparison.Ordinal) &&
            context.Request.RouteValues[route] is string slug &&
            context.RequestServices.GetService<KnownWorkspaces>() is { } known &&
            await known.FindNewAddressAsync(slug, context.RequestAborted) is { } now)
            context.Request.RouteValues[route] = now;
    }

    private async Task SaveAsync(HttpContext context, ClaimsPrincipal user)
    {
        var store = context.RequestServices.GetService<ISignInStore>();
        if (store is null && context.RequestServices.GetService<ProfileCopies>() is null || SignedInPerson.Find(user) is not { } person) return;
        // For a few seconds after signing up, until Accounts has written the first workspace.
        if (context.Features.Get<WorkspacesInToken>() is not { Json: { } json } token) throw new AccountNotReadyException();

        // The hash alone isn't enough: another server may have stored something else in between.
        var key = (typeof(SignInMiddleware), person.Sub);
        var seen = (Hash: WorkspaceClaims.Hash(json), token.IssuedAt);
        SignedInWorkspaces? news = null;
        if (!cache.TryGetValue(key, out (string, DateTimeOffset) last) || last != seen)
        {
            var (entries, error) = WorkspaceClaims.Parse(json, app.Id);
            if (entries is null) logger.LogError("The workspaces in an access token can't be read, so they stay as they were: {Error}", error);
            else news = new(entries, seen.Hash, seen.IssuedAt);
        }
        if (store is not null) await store.SaveAsync(person, news, context.RequestAborted);
        if (news is not null && context.RequestServices.GetService<KnownWorkspaces>() is { } known)
            await known.KeepAsync(person.Sub, news, context.RequestAborted);
        // Last: a page's first requests come together, and each of them needs all of this to be there.
        cache.Set(key, seen, Remember);
    }
}
