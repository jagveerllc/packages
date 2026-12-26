using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Storage;

public static class StorageSetup
{
    /// <summary>
    /// Adds <see cref="IObjectStore"/> for the bucket in the <c>Storage</c> section, which is checked at startup. Only the
    /// provider in use is built, so the default needs no settings.
    /// </summary>
    public static IServiceCollection AddStorage(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<StorageOptions>().Bind(configuration.GetSection(StorageOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<StorageOptions>, StorageOptionsValidator>());
        services.TryAddSingleton<IObjectStore>(provider => provider.GetRequiredService<IOptions<StorageOptions>>().Value.Provider switch
        {
            StorageProvider.S3 => ActivatorUtilities.CreateInstance<S3ObjectStore>(provider),
            StorageProvider.Gcs => ActivatorUtilities.CreateInstance<GcsObjectStore>(provider),
            _ => new NoObjectStore()
        });
        return services;
    }
}
