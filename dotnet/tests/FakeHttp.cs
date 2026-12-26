using System.Net;
using System.Text;

namespace Jagveer.Platform.Tests;

/// <summary>Answers an HTTP client from the test, and keeps what was asked.</summary>
internal sealed class FakeHttp(Func<FakeHttp.Request, HttpResponseMessage> answer) : HttpMessageHandler
{
    /// <param name="Line">The method and the address without its host: <c>POST v1/reports</c>.</param>
    internal sealed record Request(string Line, string Body, string? Token);

    private readonly List<Request> _requests = [];

    public FakeHttp(HttpStatusCode status, string json = "{}") : this(_ => Reply(status, json)) { }

    public IReadOnlyList<Request> Requests
    {
        get { lock (_requests) return [.. _requests]; }
    }

    public HttpClient CreateClient() => new(this, disposeHandler: false);

    public static HttpResponseMessage Reply(HttpStatusCode status, string json = "{}") =>
        new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage message, CancellationToken cancellationToken)
    {
        var request = new Request($"{message.Method} {message.RequestUri!.PathAndQuery.TrimStart('/')}",
            message.Content is null ? "" : await message.Content.ReadAsStringAsync(cancellationToken),
            message.Headers.Authorization?.Parameter);
        lock (_requests) _requests.Add(request);
        var response = answer(request);
        response.RequestMessage = message;
        return response;
    }
}

/// <summary>A clock that the test moves.</summary>
internal sealed class FakeClock : TimeProvider
{
    public DateTimeOffset Now { get; set; } = new(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);

    public override DateTimeOffset GetUtcNow() => Now;
}
