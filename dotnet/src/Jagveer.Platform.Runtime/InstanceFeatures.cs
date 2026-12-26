using System.Diagnostics.Metrics;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime;

/// <summary>A negative gate only. Hosts still check identity, grants, quotas and resource permissions.</summary>
public static class InstanceFeatures
{
    private static readonly Meter Meter = new("Jagveer.Platform.Runtime");
    private static readonly Counter<long> Denials = Meter.CreateCounter<long>("jagveer.instance.feature.denials");

    public static bool Enabled(this InstanceConfiguration snapshot, string feature)
    {
        var known = snapshot.Features.TryGetValue(feature, out var enabled);
        if (known && enabled) return true;
        // Bounded labels only. Do not record user input, capability names or instance IDs.
        Denials.Add(1, new KeyValuePair<string, object?>("reason", known ? "disabled" : "unknown"));
        return false;
    }

    /// <summary>
    /// 404 <c>feature-disabled</c> while <c>Features:{feature}</c> is off. For what makes something new: people can still see
    /// and remove what they have. It reads the <see cref="InstanceConfiguration"/> that the app added to its services.
    /// </summary>
    public static TBuilder RequireInstanceFeature<TBuilder>(this TBuilder endpoint, string feature) where TBuilder : IEndpointConventionBuilder =>
        endpoint.AddEndpointFilter((context, next) =>
            context.HttpContext.RequestServices.GetRequiredService<InstanceConfiguration>().Enabled(feature)
                ? next(context)
                : throw new FeatureDisabledException(feature));
}
