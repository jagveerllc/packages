using System.Buffers;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Hosting;

/// <summary>Events that an operator's alerts look for by number. A number never changes.</summary>
public static class LogEvents
{
    /// <summary>
    /// Money or usage is wrong until a person corrects it. The line says what and where. Not for what is tried again by itself.
    /// </summary>
    public static readonly EventId CorrectByHand = new(7001, nameof(CorrectByHand));

    /// <summary>A workspace has used most of the downloads that its plan includes this month. Nothing is broken.</summary>
    public static readonly EventId DownloadsNearLimit = new(7110, nameof(DownloadsNearLimit));
}

/// <summary>
/// One JSON object per line, whatever is in it: <c>severity</c> as log services name it, <c>message</c> with the exception
/// after it, <c>category</c>, <c>time</c>, and <c>eventId</c> of an event that has one.
/// </summary>
internal sealed class LogLines() : ConsoleFormatter(FormatterName)
{
    public const string FormatterName = "lines";

    // Nothing here is ever HTML, so quotation marks and accents stay readable.
    private static readonly JsonWriterOptions Json = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public override void Write<TState>(in LogEntry<TState> entry, IExternalScopeProvider? scopes, TextWriter writer)
    {
        var refused = IsToolRefusal(entry.Category, entry.Exception);
        var message = entry.Formatter(entry.State, entry.Exception);
        if (entry.Exception is { } exception)
        {
            var text = refused ? exception.Message : exception.ToString();
            message = message.Length == 0 ? text : $"{message}\n{text}";
        }

        var line = new ArrayBufferWriter<byte>(512);
        using (var json = new Utf8JsonWriter(line, Json))
        {
            json.WriteStartObject();
            json.WriteString("time", DateTime.UtcNow);
            json.WriteString("severity", Severity(refused ? LogLevel.Information : entry.LogLevel));
            json.WriteString("category", entry.Category);
            if (entry.EventId.Id != 0) json.WriteNumber("eventId", entry.EventId.Id);
            json.WriteString("message", message);
            json.WriteEndObject();
        }
        writer.Write(Encoding.UTF8.GetString(line.WrittenSpan));
        writer.Write('\n');
    }

    /// <summary>
    /// The MCP library logs every exception of a tool as an error. Its own <c>McpException</c> is how a tool tells the
    /// assistant no, so nobody has to look. The type goes by its name, because not every server has the library.
    /// </summary>
    private static bool IsToolRefusal(string category, Exception? exception)
    {
        if (category != "ModelContextProtocol.Server.McpServer") return false;
        for (var type = exception?.GetType(); type is not null; type = type.BaseType)
            if (type.FullName == "ModelContextProtocol.McpException") return true;
        return false;
    }

    private static string Severity(LogLevel level) => level switch
    {
        LogLevel.Critical => "CRITICAL",
        LogLevel.Error => "ERROR",
        LogLevel.Warning => "WARNING",
        LogLevel.Information => "INFO",
        _ => "DEBUG"
    };
}

/// <summary>Lines for a log service everywhere but on a developer's screen, unless <c>Logging:Console:FormatterName</c> says otherwise.</summary>
internal sealed class ChooseLogLines(IHostEnvironment environment) : IPostConfigureOptions<ConsoleLoggerOptions>
{
    public void PostConfigure(string? name, ConsoleLoggerOptions options)
    {
        if (!environment.IsDevelopment()) options.FormatterName ??= LogLines.FormatterName;
    }
}
