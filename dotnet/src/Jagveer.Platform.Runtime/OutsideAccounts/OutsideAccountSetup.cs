using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Jagveer.Platform.Runtime.OutsideAccounts;

public static class OutsideAccountSetup
{
    /// <summary>
    /// Adds <see cref="IOutsideAccounts"/> and <see cref="OutsideSignIn"/>. The context needs
    /// <see cref="OutsideAccountTable.AddOutsideAccountTable"/>, and the app needs <c>AddOutbound</c> and
    /// <c>AddAppSecret</c>. Add each service with <see cref="AddOAuthProvider{TProvider}"/>.
    /// </summary>
    public static IServiceCollection AddOutsideAccounts<TContext>(this IServiceCollection services) where TContext : DbContext
    {
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddSingleton<OutsideSignIn>();
        services.TryAddSingleton<IOutsideAccounts, OutsideAccounts<TContext>>();
        return services;
    }

    /// <summary>Adds a service where people sign in. Ask for it by its class, or for all as <see cref="OAuthProvider"/>.</summary>
    public static IServiceCollection AddOAuthProvider<TProvider>(this IServiceCollection services) where TProvider : OAuthProvider
    {
        services.AddSingleton<TProvider>();
        services.AddSingleton<OAuthProvider>(provider => provider.GetRequiredService<TProvider>());
        return services;
    }
}
