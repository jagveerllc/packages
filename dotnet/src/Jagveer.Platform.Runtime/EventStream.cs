using System.Text;
using System.Text.Json;
using Jagveer.Platform.Runtime.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime;

/// <summary>One event of an <see cref="EventStream"/>.</summary>
/// <param name="Name">What happened, such as <c>step</c> or <c>answer</c>. <c>problem</c> and <c>end</c> are the stream's own.</param>
/// <param name="Data">Sent as JSON, like an answer of any other endpoint.</param>
public sealed record StreamEvent(string Name, object Data);

/// <summary>
/// An answer that arrives bit by bit, for an endpoint to return: <c>return new EventStream(AnswerAsync(question, ct))</c>.
/// <c>EventStreams</c> of <c>@jagveerllc/platform/http</c> reads it.
/// <para>
/// What goes wrong before the first event is answered like in any other endpoint. Later it is an event, <c>problem</c>, with
/// the same members. The last event is <c>end</c>, so a stream without one of the two was cut.
/// </para>
/// </summary>
/// <param name="events">
/// To be read again when its connection drops, a GET gives its events in the same order each time, from the first one on.
/// It stops when the client goes away: the endpoint's cancellation token says so.
/// </param>
public sealed class EventStream(IAsyncEnumerable<StreamEvent> events) : IResult
{
    /// <summary>After this long without an event a line without meaning goes out, before a proxy gives the connection up.</summary>
    internal TimeSpan Quiet { get; init; } = TimeSpan.FromSeconds(15);

    public async Task ExecuteAsync(HttpContext context)
    {
        context.Features.Set(this);
        await using var source = events.GetAsyncEnumerator(context.RequestAborted);
        while (true)
        {
            var next = source.MoveNextAsync().AsTask();
            while (!next.IsCompleted)
            {
                await ((Task)next).WaitAsync(Quiet).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
                if (!next.IsCompleted) await WriteAsync(context, ": still here\n\n");
            }
            if (!await next) break;
            await SendAsync(context, source.Current.Name, source.Current.Data);
        }
        await SendAsync(context, "end", new { });
    }

    /// <summary>Whether an event can still say what went wrong.</summary>
    internal static bool IsOpen(HttpContext context) => context.Response.HasStarted && context.Features.Get<EventStream>() is not null;

    internal static Task SendAsync(HttpContext context, string name, object data)
    {
        var json = context.RequestServices.GetRequiredService<IOptions<JsonOptions>>().Value.SerializerOptions;
        return WriteAsync(context, $"event: {name}\ndata: {JsonSerializer.Serialize(data, data.GetType(), json)}\n\n");
    }

    private static async Task WriteAsync(HttpContext context, string text)
    {
        var response = context.Response;
        if (!response.HasStarted)
        {
            response.ContentType = "text/event-stream";
            response.Headers.CacheControl = "no-store";
            // nginx passes each event on as it comes.
            response.Headers["X-Accel-Buffering"] = "no";
        }
        await response.WriteAsync(text, Encoding.UTF8);
        await response.Body.FlushAsync();
    }
}
