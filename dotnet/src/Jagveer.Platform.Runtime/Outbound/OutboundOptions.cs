using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Outbound;

/// <summary>The <c>Outbound</c> section: where the server may go for people.</summary>
public sealed class OutboundOptions
{
    public const string SectionName = "Outbound";

    /// <summary>
    /// Hosts in your own network that people may use, such as <c>jira.internal.example.org</c>: exact names or addresses,
    /// without a port. Everything else has to be on the public internet.
    /// </summary>
    public List<string>? AllowedHosts { get; set; }

    internal bool Lists(string host) => AllowedHosts?.Any(entry => string.Equals(entry.Trim(), host.Trim('[', ']'), StringComparison.OrdinalIgnoreCase)) == true;
}

internal sealed class OutboundOptionsValidator : IValidateOptions<OutboundOptions>
{
    public ValidateOptionsResult Validate(string? name, OutboundOptions options)
    {
        var wrong = options.AllowedHosts?.Where(entry => Uri.CheckHostName(entry.Trim()) == UriHostNameType.Unknown).ToList() ?? [];
        return wrong.Count == 0
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail(wrong.Select(entry =>
                $"Outbound:AllowedHosts: '{entry}' must be a host name or an address, without a scheme, port or path."));
    }
}
