using System.Net;
using System.Net.Sockets;

namespace Jagveer.Platform.Runtime.Outbound;

/// <summary>Which addresses a request to somebody else's URL may reach: public ones.</summary>
internal static class OutboundAddresses
{
    private static readonly IPNetwork[] Private = Networks(
        "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "127.0.0.0/8", "fc00::/7", "::1/128");

    private static readonly IPNetwork[] Special = Networks(
        "0.0.0.0/8", "169.254.0.0/16", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "198.18.0.0/15", "198.51.100.0/24",
        "203.0.113.0/24", "224.0.0.0/3");

    /// <summary>Where cloud machines find their credentials, outside the link-local range. Never reachable.</summary>
    private static readonly IPAddress[] Metadata =
        [.. new[] { "168.63.129.16", "100.100.100.200", "fd00:ec2::254", "fd20:ce::254" }.Select(IPAddress.Parse)];

    private static readonly IPNetwork Global = IPNetwork.Parse("2000::/3");
    private static readonly IPNetwork[] Tunnels = Networks("2001::/23", "2001:db8::/32", "3fff::/20");
    private static readonly IPNetwork SixToFour = IPNetwork.Parse("2002::/16");
    private static readonly IPNetwork Nat64 = IPNetwork.Parse("64:ff9b::/96");

    /// <param name="listed">The host is in <c>Outbound:AllowedHosts</c>, so it may be in a private network.</param>
    public static bool MayReach(IPAddress address, bool listed)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        // Without the network interface that can be named after a %: an address with one equals no other.
        else if (address.AddressFamily == AddressFamily.InterNetworkV6) address = new IPAddress(address.GetAddressBytes());
        if (Metadata.Contains(address)) return false;
        if (Private.Any(network => network.Contains(address))) return listed;
        if (address.AddressFamily == AddressFamily.InterNetwork) return !Special.Any(network => network.Contains(address));

        // These two carry an IPv4 address, and that is where they lead.
        var bytes = address.GetAddressBytes();
        if (SixToFour.Contains(address)) return MayReach(new IPAddress(bytes.AsSpan(2, 4)), false);
        if (Nat64.Contains(address)) return MayReach(new IPAddress(bytes.AsSpan(12, 4)), false);
        return Global.Contains(address) && !Tunnels.Any(network => network.Contains(address));
    }

    private static IPNetwork[] Networks(params string[] ranges) => [.. ranges.Select(range => IPNetwork.Parse(range))];
}
