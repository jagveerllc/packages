using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.RateLimits;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>Which scheme checks which token, by how the token starts.</summary>
public sealed class SignInOptions
{
    internal List<(string Prefix, string Scheme)> Schemes { get; } = [];

    /// <summary>Sends API keys to the app's own scheme, which it adds to the builder that <c>AddSignIn</c> returns.</summary>
    public SignInOptions UseKeys(string prefix, string scheme)
    {
        Schemes.Add((prefix, scheme));
        return this;
    }

    internal string? Find(string? token) =>
        token is null ? null : Schemes.Find(s => token.StartsWith(s.Prefix, StringComparison.Ordinal)).Scheme;
}

public static class SignInSetup
{
    /// <summary>
    /// People sign in with Accounts, and every endpoint with <c>RequireAuthorization()</c> needs that. After
    /// <see cref="AccountsSetup.AddAccounts{TContext}"/>. Register an <see cref="ISignInStore"/> to keep people and workspaces.
    /// </summary>
    public static AuthenticationBuilder AddSignIn(this IServiceCollection services, Action<SignInOptions>? configure = null)
    {
        services.Configure(configure ?? (_ => { }));
        services.AddMemoryCache();
        services.AddAuthorization();
        services.AddSingleton<IConfigureOptions<JwtBearerOptions>, AccessTokens>();
        var builder = services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
            options.ForwardDefaultSelector = context => context.RequestServices.GetRequiredService<IOptions<SignInOptions>>().Value
                .Find(BearerChallenge.TokenOf(context.Request)));
        // ASP.NET Core makes keys for cookies at each start, and warns that they are lost with the container. Nothing here has
        // cookies, and AppSecret has the keys for everything else.
        foreach (var keys in services.Where(service => service.ImplementationType?.Name == "DataProtectionHostedService").ToList()) services.Remove(keys);
        return builder;
    }

    /// <summary>
    /// Assistants that people connect in Accounts to one workspace, on endpoints marked <see cref="Agents.ForAgents"/>. Add
    /// <see cref="ConnectionEndpoints.MapConnections"/> too.
    /// </summary>
    /// <param name="name">The deployment's name: <c>Instance:Name</c>, or the product's.</param>
    /// <param name="enabled">The deployment's <c>Features:connectors</c>.</param>
    /// <param name="permissions">What the app's product in Accounts offers. Every connection has the first.</param>
    public static AuthenticationBuilder AddConnections<TAdmission>(
        this AuthenticationBuilder builder, string name, bool enabled, params string[] permissions)
        where TAdmission : class, IConnectionAdmission
    {
        ArgumentOutOfRangeException.ThrowIfZero(permissions.Length);
        builder.Services.AddSingleton(provider =>
            new ConnectionSettings(enabled, name, permissions, provider.GetRequiredService<AppInstance>().PublicUrl));
        builder.Services.AddScoped<IConnectionAdmission, TAdmission>();
        builder.Services.Configure<SignInOptions>(options => options.UseKeys(ConnectionClient.TokenPrefix, ConnectionHandler.SchemeName));
        return builder.AddScheme<AuthenticationSchemeOptions, ConnectionHandler>(ConnectionHandler.SchemeName, null);
    }

    /// <summary>
    /// Finds out who is asking and what they may use, in this order: limits per address, the token, deleted accounts, what
    /// keys and assistants may do, the app's <see cref="ISignInStore"/>, authorization, limits per person. After
    /// <c>UseProblems()</c> and before the endpoints.
    /// </summary>
    public static IApplicationBuilder UseAccounts(this IApplicationBuilder app) => app
        .UseMiddleware<AddressLimit>()
        .UseAuthentication()
        .UseMiddleware<SignInMiddleware>()
        .UseAuthorization()
        .UseMiddleware<EndpointLimitMiddleware>();
}
