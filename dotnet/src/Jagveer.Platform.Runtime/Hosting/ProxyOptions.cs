using System.Net;
using System.Net.Sockets;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Options;
using IPNetwork = System.Net.IPNetwork;

namespace Jagveer.Platform.Runtime.Hosting;

/// <summary>
/// The <c>ForwardedHeaders</c> section: which proxies may say who the client is. The host is never taken from them, because
/// even a trusted gateway can pass on one that the client made up. Proxies have to keep <c>Host</c> instead.
/// </summary>
public sealed class ProxyOptions
{
    public const string SectionName = "ForwardedHeaders";

    /// <summary>
    /// Addresses (<c>192.0.2.1</c>) or ranges (<c>10.0.0.0/8</c>) of the proxies. Empty trusts this computer only.
    /// Unset by default, because binding adds to a list that is there.
    /// </summary>
    public List<string>? KnownNetworks { get; set; }

    /// <summary>
    /// How many proxies are in front, counted from the app. Each has to be in <see cref="KnownNetworks"/>. Google Cloud's
    /// load balancer counts as two: its front ends' ranges, and the address of its forwarding rule.
    /// </summary>
    public int ForwardLimit { get; set; } = 1;

    internal static IPNetwork? Parse(string? entry)
    {
        var value = entry?.Trim() ?? "";
        if (value.Contains('/')) return IPNetwork.TryParse(value, out var network) ? network : null;
        return IPAddress.TryParse(value, out var address)
            ? new IPNetwork(address, address.AddressFamily == AddressFamily.InterNetwork ? 32 : 128)
            : null;
    }
}

internal sealed class ProxyOptionsValidator : IValidateOptions<ProxyOptions>
{
    public ValidateOptionsResult Validate(string? name, ProxyOptions options)
    {
        var failures = new List<string>();
        if (options.ForwardLimit < 1) failures.Add("ForwardedHeaders:ForwardLimit must be 1 or more.");
        foreach (var entry in options.KnownNetworks?.Where(entry => ProxyOptions.Parse(entry) is null) ?? [])
            failures.Add($"ForwardedHeaders:KnownNetworks: '{entry}' isn't an address or a range such as 10.0.0.0/8.");
        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }
}

internal sealed class ConfigureForwardedHeaders(IOptions<ProxyOptions> proxies) : IConfigureOptions<ForwardedHeadersOptions>
{
    public void Configure(ForwardedHeadersOptions options)
    {
        options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        options.ForwardLimit = proxies.Value.ForwardLimit;
        if (proxies.Value.KnownNetworks is not { Count: > 0 } known) return;
        options.KnownIPNetworks.Clear();
        options.KnownProxies.Clear();
        foreach (var entry in known) options.KnownIPNetworks.Add(ProxyOptions.Parse(entry)!.Value);
    }
}
