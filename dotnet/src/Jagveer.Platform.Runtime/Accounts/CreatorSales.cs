using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Jagveer.Platform.Contracts.Accounts;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>Whether people sell what they make in the app, through Accounts' creator marketplace. Off by default.</summary>
public sealed class CreatorSalesOptions
{
    public const string SectionName = "Commerce";

    public bool CreatorSales { get; set; }

    /// <summary>What Accounts sends to ask, before it takes a payment, whether the app can deliver what is bought.</summary>
    public string DeliveryCheckKey { get; set; } = "";
}

internal sealed class CreatorSalesOptionsValidator : IValidateOptions<CreatorSalesOptions>
{
    public ValidateOptionsResult Validate(string? name, CreatorSalesOptions options) =>
        !options.CreatorSales || options.DeliveryCheckKey is { Length: >= 32 and <= 256 } key && key.All(c => c is > ' ' and <= '~')
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail("Commerce:DeliveryCheckKey must have 32 to 256 letters, digits or signs, without spaces, when Commerce:CreatorSales is on. " +
                "Accounts has the same value in Marketplace:DeliveryChecks:<product>:Secret.");
}

/// <summary>What only the app knows about something that is sold in it.</summary>
public interface IDelivery
{
    /// <summary>
    /// Whether the app would open exactly this version for the buyer now: it is what is on sale, they may see it, and nothing of
    /// the publisher's plan is used up. It never gives access or asks Accounts for a price. The request comes from Accounts, but
    /// its resource and version are only text.
    /// </summary>
    Task<bool> IsReadyAsync(DeliveryCheckRequest request, CancellationToken ct);
}

public static class CreatorSalesSetup
{
    /// <summary>
    /// What people sell in the app: <c>Commerce:CreatorSales</c> with <c>Commerce:DeliveryCheckKey</c>. The rest is
    /// <c>CommerceClient</c>, and <c>marketplace</c> in the app's <c>deploy/product.json</c>.
    /// </summary>
    public static IServiceCollection AddCreatorSales<TDelivery>(this IServiceCollection services, IConfiguration configuration)
        where TDelivery : class, IDelivery
    {
        services.AddOptions<CreatorSalesOptions>().Bind(configuration.GetSection(CreatorSalesOptions.SectionName)).ValidateOnStart();
        return services.AddSingleton<IValidateOptions<CreatorSalesOptions>, CreatorSalesOptionsValidator>()
            .AddSingleton(provider => provider.GetRequiredService<IOptions<CreatorSalesOptions>>().Value)
            .AddScoped<IDelivery, TDelivery>();
    }

    /// <summary><c>POST /api/commerce/delivery-check</c>, which only Accounts can call. It exists only while people can sell.</summary>
    public static void MapCreatorSales(this IEndpointRouteBuilder app)
    {
        if (app.ServiceProvider.GetRequiredService<CreatorSalesOptions>() is not { CreatorSales: true } options) return;
        var key = Encoding.UTF8.GetBytes(options.DeliveryCheckKey);
        app.MapPost(DeliveryCheckRequest.Path, (HttpContext context, IDelivery delivery, AppInstance here, CancellationToken ct) =>
                CheckAsync(context, key, here.Id, delivery, ct))
            .AllowAnonymous().WithMetadata(new RequestSizeLimitAttribute(2048)).ExcludeFromDescription();
    }

    private static async Task<IResult> CheckAsync(HttpContext context, byte[] key, string product, IDelivery delivery, CancellationToken ct)
    {
        context.Response.Headers.CacheControl = "no-store";
        // The key comes first: without it, no body gets another answer than an address that doesn't exist.
        if (!context.Request.Headers.TryGetValue(DeliveryCheckRequest.KeyHeader, out var sent) || sent.Count != 1 ||
            !CryptographicOperations.FixedTimeEquals(key, Encoding.UTF8.GetBytes(sent.ToString())) || !context.Request.HasJsonContentType())
            return Results.NotFound();
        DeliveryCheckRequest? request;
        try { request = await context.Request.ReadFromJsonAsync<DeliveryCheckRequest>(ct); }
        catch (JsonException) { return Results.NotFound(); }
        if (request is not { Kind: "sale" or "tip", Resource.Length: > 0 and <= 63, Version.Length: > 0 and <= 128, Subject.Length: > 0 and <= 255 } ||
            request.Product != product || !Guid.TryParseExact(request.Id, "N", out _) || !await delivery.IsReadyAsync(request, ct))
            return Results.NotFound();
        context.Response.Headers[DeliveryCheckRequest.ReceiptHeader] = request.Id;
        return Results.NoContent();
    }
}
