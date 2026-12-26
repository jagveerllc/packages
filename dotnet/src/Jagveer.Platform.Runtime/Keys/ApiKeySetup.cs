using System.Security.Claims;
using System.Text.Encodings.Web;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.RateLimits;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Keys;

public static class ApiKeySetup
{
    internal const string Feature = "apiKeys";

    /// <summary>
    /// People make keys for scripts and assistants, which then reach the endpoints marked with
    /// <see cref="Agents.AllowKeys{TBuilder}"/> and <see cref="Agents.ForAgents{TBuilder}"/>. The keys are in the tables of
    /// <c>AddAccountTables</c>. None works, and nobody makes one, while <c>Features:apiKeys</c> is off.
    /// </summary>
    /// <param name="prefix">How each key starts, such as <c>arxtic_key_</c>, so that scanners recognize a leaked one.</param>
    /// <param name="scopes">What a key can be allowed to do. Each has the first.</param>
    public static AuthenticationBuilder AddApiKeys<TRules>(this AuthenticationBuilder builder, string prefix, params string[] scopes)
        where TRules : class, IApiKeyRules
    {
        ArgumentOutOfRangeException.ThrowIfZero(scopes.Length);
        builder.Services.AddSingleton(new ApiKeySettings(prefix, scopes));
        builder.Services.AddScoped<IApiKeyRules, TRules>();
        builder.Services.AddScoped(provider => new ApiKeys(provider.GetRequiredService<AccountsDb>(), provider.GetRequiredService<IApiKeyRules>(),
            provider.GetRequiredService<ApiKeySettings>(), provider.GetRequiredService<TimeProvider>(), provider.GetRequiredService<InstanceConfiguration>()));
        builder.Services.Configure<SignInOptions>(options => options.UseKeys(prefix, ApiKeyHandler.SchemeName));
        return builder.AddScheme<AuthenticationSchemeOptions, ApiKeyHandler>(ApiKeyHandler.SchemeName, null);
    }

    /// <summary>
    /// <c>/api/workspaces/{slug}/api-keys</c>, which the page of <c>@jagveerllc/platform/accounts</c> calls. Only for people who are
    /// signed in: a key can't make another.
    /// </summary>
    public static RouteGroupBuilder MapApiKeys(this IEndpointRouteBuilder app)
    {
        var keys = app.MapGroup("/api/workspaces/{slug}/api-keys").RequireAuthorization().WithTags("API keys");
        keys.MapGet("", async (string slug, ClaimsPrincipal user, ApiKeys all, CancellationToken ct) =>
            new { items = await all.ListAsync(user.FindFirstValue("sub")!, slug, ct) });
        keys.MapPost("", async (string slug, NewApiKey body, ClaimsPrincipal user, ApiKeys all, CancellationToken ct) =>
            Results.Created((string?)null, await all.MakeAsync(user.FindFirstValue("sub")!, slug, body, ct)))
            .RequireInstanceFeature(Feature).LimitSensitive();
        keys.MapDelete("/{id:guid}", async (string slug, Guid id, ClaimsPrincipal user, ApiKeys all, CancellationToken ct) =>
        {
            await all.RevokeAsync(user.FindFirstValue("sub")!, slug, id, ct);
            return Results.NoContent();
        });
        return keys;
    }

    /// <summary>Checks the key alone. What its person may still do in the workspace is for the app, once their workspaces are up to date.</summary>
    private sealed class ApiKeyHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, InstanceConfiguration instance, ApiKeys keys)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        public const string SchemeName = "ApiKey";

        protected override async Task<AuthenticateResult> HandleAuthenticateAsync() =>
            instance.Enabled(Feature) && await keys.UseAsync(BearerChallenge.TokenOf(Request), Context.RequestAborted) is { } key
                ? AuthenticateResult.Success(new AuthenticationTicket(Agents.ForKey(SchemeName, key), SchemeName))
                : AuthenticateResult.Fail("The API key was refused.");

        protected override Task HandleChallengeAsync(AuthenticationProperties properties)
        {
            BearerChallenge.Write(Context);
            return Task.CompletedTask;
        }
    }
}
