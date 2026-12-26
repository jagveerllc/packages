using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Ai;

public static class AiSetup
{
    /// <summary>The name of the HTTP client behind <see cref="AiConnection"/>, for a test that answers it.</summary>
    public const string HttpClientName = "ai";

    /// <summary>
    /// Adds <see cref="IAiClient"/>, <see cref="AiModels"/> and <see cref="AiConnection"/> with the settings of <c>Ai:*</c>. Nothing
    /// asks a model until an operator sets <c>Ai:Provider</c>.
    /// </summary>
    public static IServiceCollection AddAi(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<AiOptions>().Bind(configuration.GetSection(AiOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<AiOptions>, AiOptionsValidator>());
        services.TryAddSingleton<AiModels>();
        services.TryAddSingleton<IGoogleAccess, GoogleAccess>();
        services.TryAddTransient<IAiClient, AiClient>();
        // A long answer of a model that thinks takes minutes. The whole answer is read, so the time and the size count for all of it.
        services.AddHttpClient<AiConnection>(HttpClientName, client =>
        {
            client.Timeout = TimeSpan.FromMinutes(5);
            client.MaxResponseContentBufferSize = AiConnection.MaxAnswerBytes;
        }).ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        return services;
    }
}
