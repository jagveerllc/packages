using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Runtime.BugReports;
using Jagveer.Platform.Runtime.Measurement;
using Jagveer.Platform.Runtime.Settings;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Jagveer.Platform.Runtime.Accounts;

public static class AccountsSetup
{
    private const string HttpClientName = "accounts";
    private const int MaxResponse = 1024 * 1024;
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);

    /// <summary>
    /// The connection to Accounts: its settings, one client per job, the pages to link to and the usage meter.
    /// </summary>
    /// <typeparam name="TContext">
    /// The context that has <see cref="AccountTables.AddAccountTables"/> in its model.
    /// </typeparam>
    /// <param name="productId">The product, such as <c>arxtic</c>. A second deployment of it has its own <c>Instance:Id</c>.</param>
    public static IServiceCollection AddAccounts<TContext>(this IServiceCollection services, IConfiguration configuration, string productId)
        where TContext : DbContext
    {
        services.AddOptions<AccountsOptions>().Bind(configuration.GetSection(AccountsOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<AccountsOptions>, AccountsOptionsValidator>());
        services.TryAddSingleton(TimeProvider.System);
        services.AddSingleton(new AppInstance(InstanceNames.Read(configuration, productId), PublicUrl(configuration)));
        services.AddSingleton<AccountLinks>();

        services.AddHttpClient(HttpClientName, client => client.MaxResponseContentBufferSize = MaxResponse)
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddSingleton<IConfigurationManager<OpenIdConnectConfiguration>>(provider =>
        {
            var accounts = provider.GetRequiredService<IOptions<AccountsOptions>>().Value;
            var retriever = new HttpDocumentRetriever(CreateClient(provider)) { RequireHttps = !accounts.IsLocal };
            return new ConfigurationManager<OpenIdConnectConfiguration>(accounts.Metadata, new OpenIdConnectConfigurationRetriever(), retriever);
        });
        services.AddSingleton<IServiceTokens>(provider =>
        {
            var issuer = provider.GetRequiredService<IConfigurationManager<OpenIdConnectConfiguration>>();
            return new ServiceTokens(() => CreateClient(provider),
                async ct => (await issuer.GetConfigurationAsync(ct)).TokenEndpoint,
                provider.GetRequiredService<AppInstance>().ServiceClient,
                provider.GetRequiredService<IOptions<AccountsOptions>>().Value.ClientSecret, Timeout, Clock(provider));
        });
        services.AddSingleton(provider => new AccountsTransport(() => CreateClient(provider),
            provider.GetRequiredService<IOptions<AccountsOptions>>().Value.ApiUrl,
            provider.GetRequiredService<IServiceTokens>(), Timeout, Clock(provider)));

        services.AddSingleton(provider => new UsageClient(Transport(provider), Product(provider), Clock(provider)));
        services.AddSingleton(provider => new WorkspaceClient(Transport(provider), Product(provider)));
        services.AddSingleton(provider => new ConnectionClient(Transport(provider), Product(provider), Clock(provider)));
        services.AddSingleton(provider => new CommerceClient(Transport(provider), Product(provider)));
        services.AddSingleton(provider => new EmailClient(Transport(provider), Product(provider)));
        services.AddSingleton(provider => new FeedClient(Transport(provider)));
        services.AddSingleton(provider => new ReportClient(Transport(provider)));
        services.AddSingleton(provider => new ProfileClient(Transport(provider)));
        services.AddSingleton(provider => new SettingsClient(Transport(provider), Product(provider)));
        services.AddSettings();
        services.AddSingleton(provider => new BugReportClient(Transport(provider)));
        Reports.SupportBridge.Register(services, configuration);
        services.AddBugReports();
        services.AddMeasurement(configuration);

        services.AddSingleton<UsageMeter<TContext>>();
        services.AddSingleton<IUsageMeter>(provider => provider.GetRequiredService<UsageMeter<TContext>>());
        services.AddMemoryCache();
        services.AddSingleton<KnownWorkspaces>();
        services.AddScoped<WorkspaceRefresh>();
        services.AddScoped(provider => new AccountsDb(provider.GetRequiredService<TContext>()));
        services.AddScoped<DeletedAccounts<TContext>>();
        services.AddScoped<IDeletedAccounts>(provider => provider.GetRequiredService<DeletedAccounts<TContext>>());
        return services;
    }

    /// <summary>
    /// The background half of <see cref="AddAccounts{TContext}"/>, in the process that runs the app's other background
    /// work. It needs an <see cref="IAccountEraser"/>, and takes an <see cref="ITeamEraser"/> and what
    /// <see cref="Reports.ReportSetup.AddReports{TContent}"/> and <see cref="Profiles.ProfileSetup.AddProfiles{TContent}"/> add
    /// when the app has them.
    /// </summary>
    public static IServiceCollection AddAccountsWorker<TContext>(this IServiceCollection services) where TContext : DbContext =>
        services.AddHostedService<AccountsWorker<TContext>>().AddHostedService<Reports.DecisionWorker<TContext>>();

    private static HttpClient CreateClient(IServiceProvider services) =>
        services.GetRequiredService<IHttpClientFactory>().CreateClient(HttpClientName);

    private static AccountsTransport Transport(IServiceProvider services) => services.GetRequiredService<AccountsTransport>();

    private static string Product(IServiceProvider services) => services.GetRequiredService<AppInstance>().Id;

    private static TimeProvider Clock(IServiceProvider services) => services.GetRequiredService<TimeProvider>();

    private static string PublicUrl(IConfiguration configuration) =>
        configuration["App:PublicUrl"]?.TrimEnd('/') is { } url && Uri.TryCreate(url, UriKind.Absolute, out var parsed) &&
        parsed.GetLeftPart(UriPartial.Authority) == url && parsed.Scheme is "http" or "https"
            ? url
            : throw new InvalidOperationException("App:PublicUrl must be where people open the app, such as https://app.example.org.");
}

/// <summary>The context named in <c>AddAccounts</c>, for the parts that don't need to know which one it is.</summary>
internal sealed record AccountsDb(DbContext Context);
