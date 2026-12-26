using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Outbound;

/// <summary>A request to an address that came from a person, a source or another service.</summary>
public sealed record OutboundRequest(string Url, HttpMethod? Method = null)
{
    /// <summary>What to send. A request with a body never follows a redirect.</summary>
    public HttpContent? Content { get; init; }

    /// <summary>
    /// Headers, credentials included. A redirect to another site gets only those that say what the answer should be:
    /// <c>Accept</c>, <c>User-Agent</c>, <c>If-None-Match</c> and <c>If-Modified-Since</c>.
    /// </summary>
    public IEnumerable<KeyValuePair<string, string>> Headers { get; init; } = [];

    /// <summary>The longest answer to read, decompressed.</summary>
    public int MaxBytes { get; init; } = 1024 * 1024;

    /// <summary>For the whole request, redirects and answer included.</summary>
    public TimeSpan Timeout { get; init; } = TimeSpan.FromSeconds(15);

    /// <summary>The app's own rule for an address, asked again for each redirect.</summary>
    public Func<Uri, bool>? MayVisit { get; init; }
}

/// <summary>An answer, whatever its status.</summary>
/// <param name="Url">What answered, after redirects.</param>
public sealed partial record OutboundResponse(HttpStatusCode Status, Uri Url, byte[] Body, HttpResponseHeaders Headers, HttpContentHeaders ContentHeaders)
{
    private static readonly EncodingProvider Encodings = CodePagesEncodingProvider.Instance;

    public bool IsSuccess => (int)Status is >= 200 and < 300;

    /// <summary>The body in the encoding that the header or the first line of the XML names, or else UTF-8.</summary>
    public string Text
    {
        get
        {
            var name = ContentHeaders.ContentType?.CharSet?.Trim('"', '\'', ' ');
            if (string.IsNullOrEmpty(name)) name = XmlEncoding().Match(Encoding.ASCII.GetString(Body, 0, Math.Min(Body.Length, 200))).Groups["name"].Value;
            using var reader = new StreamReader(new MemoryStream(Body), Find(name) ?? Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
            return reader.ReadToEnd();
        }
    }

    /// <summary>How long the server asks to wait.</summary>
    public TimeSpan? RetryAfter
    {
        get
        {
            var wait = Headers.RetryAfter?.Delta ?? Headers.RetryAfter?.Date - (Headers.Date ?? DateTimeOffset.UtcNow);
            return wait < TimeSpan.Zero ? TimeSpan.Zero : wait;
        }
    }

    // A line that can be read before its encoding is known is not in UTF-16, whatever it says.
    [GeneratedRegex(@"^\s*<\?xml\s[^>]*?\bencoding\s*=\s*[""'](?!utf-?(?:16|32))(?<name>[\w.:-]+)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex XmlEncoding();

    private static Encoding? Find(string? name)
    {
        if (string.IsNullOrEmpty(name)) return null;
        if (Encodings.GetEncoding(name) is { } encoding) return encoding;
        try
        {
            return Encoding.GetEncoding(name);
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException) // UTF-7 is the second.
        {
            return null;
        }
    }
}

/// <summary>Why a request got no answer, in words for whoever entered the address.</summary>
public sealed class OutboundException(string message, bool mayWorkLater = false, Exception? inner = null) : Exception(message, inner)
{
    /// <summary>The other server is slow or away. Otherwise trying the same again changes nothing.</summary>
    public bool MayWorkLater { get; } = mayWorkLater;
}

/// <summary>
/// The only way to an address that somebody else chose. It reaches public addresses only, checked when it connects, so a
/// name can't lead into the server's own network. Nothing is kept between requests, and no proxy is used.
/// </summary>
public sealed class OutboundHttp(IHttpClientFactory clients, IOptions<OutboundOptions> options)
{
    /// <summary>The name of the HTTP client. A test gives it a handler of its own.</summary>
    public const string ClientName = "outbound";

    private const int MaxRedirects = 5;
    private static readonly TimeSpan ConnectAttempt = TimeSpan.FromSeconds(3);

    private static readonly HashSet<string> ForEverySite =
        new(["Accept", "Accept-Language", "User-Agent", "If-None-Match", "If-Modified-Since"], StringComparer.OrdinalIgnoreCase);

    /// <summary>
    /// Why an address can't be used, or null. For the moment someone enters it: where its name leads is checked by each
    /// request.
    /// </summary>
    public string? Check(string? url)
    {
        if (!Uri.TryCreate(url?.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
            return "Enter an address that starts with https://.";
        if (uri.UserInfo.Length > 0) return "The address can't contain a user name or password.";
        var local = uri.IsLoopback || IPAddress.TryParse(uri.IdnHost.Trim('[', ']'), out var address) && !OutboundAddresses.MayReach(address, false);
        return local && !options.Value.Lists(uri.IdnHost) ? "That address isn't on the public internet." : null;
    }

    /// <summary>The same for an address that private things are posted to: only with https, unless the operator lists its host.</summary>
    internal string? CheckReceiver(string url) => Check(url)
        ?? (new Uri(url) is var uri && (uri.Scheme == Uri.UriSchemeHttps || options.Value.Lists(uri.IdnHost)) ? null : "Enter an address that starts with https://.");

    /// <exception cref="OutboundException">There is no answer, or it is too long.</exception>
    public async Task<OutboundResponse> SendAsync(OutboundRequest request, CancellationToken ct)
    {
        using var content = request.Content;
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(request.Timeout);
        using var client = clients.CreateClient(ClientName);
        client.Timeout = Timeout.InfiniteTimeSpan;
        if (Check(request.Url) is { } refusal) throw new OutboundException(refusal);
        var first = new Uri(request.Url.Trim());
        var url = first;
        try
        {
            for (var redirects = 0; ; redirects++)
            {
                if (request.MayVisit?.Invoke(url) == false) throw new OutboundException($"The address leads to {url.Host}, which isn't allowed here.");
                using var message = Message(request, url, first);
                using var response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
                if (request.Content is null && (message.Method == HttpMethod.Get || message.Method == HttpMethod.Head)
                    && Target(response, url) is { } next)
                {
                    if (redirects == MaxRedirects) throw new OutboundException($"{url.Host} redirects too often.");
                    if (Check(next.AbsoluteUri) is { } wrong) throw new OutboundException($"{url.Host} leads elsewhere. {wrong}");
                    if (url.Scheme == Uri.UriSchemeHttps && next.Scheme != Uri.UriSchemeHttps)
                        throw new OutboundException($"{url.Host} leads to an address without https.");
                    url = next;
                    continue;
                }
                var body = await ReadAsync(response.Content, request.MaxBytes, url, deadline.Token);
                return new(response.StatusCode, url, body, response.Headers, response.Content.Headers);
            }
        }
        catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new OutboundException($"{url.Host} didn't answer within {request.Timeout.TotalSeconds:0} seconds.", true, ex);
        }
        catch (HttpRequestException ex) when (ex.InnerException is OutboundException refused)
        {
            throw refused;
        }
        catch (Exception ex) when (ex is HttpRequestException or IOException)
        {
            throw new OutboundException($"{url.Host} can't be reached.", true, ex);
        }
    }

    private static HttpRequestMessage Message(OutboundRequest request, Uri url, Uri first)
    {
        var message = new HttpRequestMessage(request.Method ?? HttpMethod.Get, url) { Content = request.Content };
        var sameSite = url.GetLeftPart(UriPartial.Authority) == first.GetLeftPart(UriPartial.Authority);
        foreach (var (name, value) in request.Headers)
            if (!name.Equals("Host", StringComparison.OrdinalIgnoreCase) && (sameSite || ForEverySite.Contains(name)))
                message.Headers.TryAddWithoutValidation(name, value);
        return message;
    }

    private static Uri? Target(HttpResponseMessage response, Uri url) =>
        (int)response.StatusCode is not (301 or 302 or 303 or 307 or 308) || response.Headers.Location is not { } location ? null
        : Uri.TryCreate(url, location, out var target) ? target
        : throw new OutboundException($"{url.Host} leads to an address that can't be read.");

    private static async Task<byte[]> ReadAsync(HttpContent content, int max, Uri url, CancellationToken ct)
    {
        await using var stream = await content.ReadAsStreamAsync(ct);
        using var body = new MemoryStream();
        var chunk = new byte[16 * 1024];
        try
        {
            while (await stream.ReadAsync(chunk, ct) is > 0 and var read)
            {
                if (body.Length + read > max) throw new OutboundException($"The answer of {url.Host} is longer than {max / 1024:N0} KB.");
                body.Write(chunk, 0, read);
            }
        }
        // It isn't compressed the way it says. The first is for gzip and deflate, the second for Brotli.
        catch (Exception ex) when (ex is InvalidDataException or InvalidOperationException)
        {
            throw new OutboundException($"The answer of {url.Host} can't be read.", true, ex);
        }
        return body.ToArray();
    }

    /// <param name="resolve">Finds the addresses of a host. Tests answer it themselves.</param>
    internal static SocketsHttpHandler CreateHandler(OutboundOptions options, Func<string, CancellationToken, Task<IPAddress[]>>? resolve = null) => new()
    {
        UseProxy = false, // A proxy would look the name up again, without the check.
        UseCookies = false,
        AllowAutoRedirect = false,
        AutomaticDecompression = DecompressionMethods.All,
        PooledConnectionLifetime = TimeSpan.FromMinutes(1),
        ConnectCallback = async (context, ct) =>
        {
            var host = context.DnsEndPoint.Host;
            var addresses = await (resolve ?? Dns.GetHostAddressesAsync)(host, ct);
            var listed = options.Lists(host);
            if (addresses.Length == 0 || !addresses.All(address => OutboundAddresses.MayReach(address, listed)))
                throw new OutboundException("That address isn't on the public internet.");
            return await ConnectAsync(addresses, context.DnsEndPoint.Port, ct);
        }
    };

    /// <summary>Tries a host's addresses in turn: one may be down, or IPv6 where the network has none.</summary>
    private static async Task<Stream> ConnectAsync(IPAddress[] addresses, int port, CancellationToken ct)
    {
        for (var i = 0; ; i++)
        {
            var last = i == addresses.Length - 1;
            var socket = new Socket(addresses[i].AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            try
            {
                using var attempt = CancellationTokenSource.CreateLinkedTokenSource(ct);
                if (!last) attempt.CancelAfter(ConnectAttempt);
                await socket.ConnectAsync(addresses[i], port, attempt.Token);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (Exception ex)
            {
                socket.Dispose();
                if (last || ct.IsCancellationRequested || ex is not (SocketException or OperationCanceledException)) throw;
            }
        }
    }
}

public static class OutboundSetup
{
    /// <summary>Adds <see cref="OutboundHttp"/>.</summary>
    public static IServiceCollection AddOutbound(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<OutboundOptions>().Bind(configuration.GetSection(OutboundOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<OutboundOptions>, OutboundOptionsValidator>());
        services.AddSingleton<OutboundHttp>();
        services.AddHttpClient(OutboundHttp.ClientName)
            .ConfigurePrimaryHttpMessageHandler(provider => OutboundHttp.CreateHandler(provider.GetRequiredService<IOptions<OutboundOptions>>().Value))
            .RemoveAllLoggers(); // They log whole addresses, and some of those are secret.
        return services;
    }
}
