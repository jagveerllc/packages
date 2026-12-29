using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Profiles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Reports;

// Selected explicitly at installation. Once enabled an outage must never send a report to a second destination.
internal sealed class SupportBridge(Func<HttpClient> create, string origin, string instance, string key, string[] kinds, bool copies = false)
{
    private static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false, AllowDuplicateProperties = false,
        RespectRequiredConstructorParameters = true, RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict, MaxDepth = 10
    };
    private static readonly JsonSerializerOptions Sent = new(JsonSerializerDefaults.Web)
        { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };
    private sealed record Eligibility(bool Independent);
    private sealed record Receipt(Guid Id);
    private sealed record Ack(Guid Epoch, long Acknowledged);
    internal sealed record Event(long Position, string ItemId, string Kind, string Version, bool Hidden, DateTimeOffset At);
    internal sealed record Page(Guid Epoch, long Position, Event[] Events);

    internal static void Register(IServiceCollection services, IConfiguration configuration)
    {
        var section = configuration.GetSection("AdministrationSupport");
        if (!section.GetValue<bool>("Enabled")) return;
        var origin = section["Origin"];
        var key = section["ServiceKey"];
        var kinds = section.GetSection("ItemKinds").Get<string[]>() ?? [];
        var copies = section.GetValue<bool>("SendCopies");
        // Inside a cluster whose network policy admits only the apps, as for Accounts:ApiUrl.
        var http = section.GetValue<bool>("AllowPrivateHttp");
        if (!Uri.TryCreate(origin, UriKind.Absolute, out var url) || !(url.Scheme == "https" || http && url.Scheme == "http") ||
            url.UserInfo.Length != 0 || origin != url.GetLeftPart(UriPartial.Authority) ||
            string.IsNullOrEmpty(key) || key.Any(char.IsWhiteSpace) ||
            !Convert.TryFromBase64String(key, new byte[64], out var length) || length < 32 ||
            kinds.Any(k => string.IsNullOrEmpty(k) || k.Length > 32 || ProfileReports.Has(k) ||
                !k.All(c => char.IsAsciiLetterLower(c) || c == '-')))
            throw new InvalidOperationException("Invalid AdministrationSupport origin, service key or item kinds.");
        services.AddHttpClient("administration-support", http =>
        {
            http.Timeout = TimeSpan.FromSeconds(8);
            http.MaxResponseContentBufferSize = 256 * 1024;
        }).RemoveAllLoggers().ConfigurePrimaryHttpMessageHandler(() =>
            new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, UseProxy = false });
        services.AddSingleton(provider => new SupportBridge(
            () => provider.GetRequiredService<IHttpClientFactory>().CreateClient("administration-support"),
            origin, provider.GetRequiredService<AppInstance>().Id, key!, kinds, copies));
    }

    public bool Moderates => kinds.Length != 0;
    /// <summary>Whether reviewers get a copy of what was reported, and a bug report its picture and log.</summary>
    public bool SendsCopies => copies;
    public bool Handles(string kind) => kinds.Contains(kind, StringComparer.Ordinal);
    internal bool Authenticates(string queue, string supplied) => queue == instance && supplied.Length == key.Length &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(supplied), Encoding.UTF8.GetBytes(key));

    // The reason is for the log. The person only learns that it didn't work.
    private static ProblemException Unavailable(Exception? reason = null) =>
        new("support-unavailable", 503, "Support unavailable", "Support cannot confirm the result. Try again later.", reason);

    // Support refuses control characters, which a name or a pasted log can have.
    private static string? Clean(string? text) =>
        text == null || !text.Any(Unprintable) ? text : new string([.. text.Where(c => !Unprintable(c))]);
    private static bool Unprintable(char c) => char.IsControl(c) && c is not ('\n' or '\r' or '\t');

    private async Task<T> Request<T>(string path, object? body, CancellationToken ct) where T : class
    {
        using var client = create();
        using var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post,
            origin + "/internal/support/v1/" + instance + "/" + path);
        request.Headers.Add("X-Instance-Key", key);
        if (body != null) request.Content = JsonContent.Create(body, options: Sent);
        try
        {
            using var response = await client.SendAsync(request, ct);
            if (response.StatusCode == HttpStatusCode.TooManyRequests)
                throw new ProblemException("report-limit", 429, "Report limit reached", "Use Support for urgent or legal matters.");
            if (body != null && path is "reports" or "bugs" && response.StatusCode is HttpStatusCode.BadRequest or
                HttpStatusCode.Conflict or HttpStatusCode.RequestEntityTooLarge)
                throw response.StatusCode == HttpStatusCode.Conflict
                    ? new ProblemException("report-received", 409, "Already reported", "Support has this report. Change its text to send another one.")
                    : new ProblemException("report-refused", (int)response.StatusCode, "Report not accepted", "Shorten or change the text and send it again.");
            if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentType?.MediaType != "application/json")
                throw Unavailable(new HttpRequestException($"Support answered {(int)response.StatusCode} to {path.Split('?')[0]}.", null, response.StatusCode));
            return await response.Content.ReadFromJsonAsync<T>(Strict, ct) ?? throw Unavailable();
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException || ex is OperationCanceledException && !ct.IsCancellationRequested)
        { throw Unavailable(ex); }
    }

    internal static bool ValidItem(string id) => Guid.TryParseExact(id, "D", out var guid) && guid != Guid.Empty && guid.ToString("D") == id;

    internal static async Task<bool> IndependentAsync(AccountsTransport accounts, string subject, ReportedAuthor author, CancellationToken ct)
    {
        var fact = await accounts.SendAsync<Eligibility>(HttpMethod.Post, "v1/workspaces/independence",
            new { subject, ownerSubject = author.Sub, author.WorkspaceId }, ct);
        return fact.Independent;
    }

    public async Task ReportAsync(AccountsTransport accounts, Report report, CancellationToken ct)
    {
        var item = report.Item;
        if (!ValidItem(item.Id)) throw Unavailable();
        var author = item.Author ?? throw Unavailable();
        if (!await IndependentAsync(accounts, report.Reporter, author, ct))
            throw new ProblemException("own-content", 400, "Cannot report", "Check that the item belongs to another person or team.");
        // Without SendCopies only the title of the item leaves the app, no pictures, links or text. With it Support keeps
        // them apart from the conversation: only the people of the queue see them.
        var receipt = await Request<Receipt>("reports", new
        {
            requestId = report.RequestId ?? Guid.NewGuid(), report.Reporter, report.Category, Reason = Clean(report.Reason), item.Kind,
            itemId = item.Id, item.Version, author = author.Sub ?? "workspace/" + author.WorkspaceId,
            membershipChecked = true, summary = Clean(item.Title),
            copy = copies ? new { item.Url, Text = Clean(item.Text), Context = Clean(item.Context), item.Images } : null
        }, ct);
        if (receipt.Id == Guid.Empty) throw Unavailable();
    }

    public async Task BugAsync(BugReport report, CancellationToken ct, Guid? requestId = null)
    {
        var receipt = await Request<Receipt>("bugs", new
        {
            requestId = requestId ?? Guid.NewGuid(), report.Reporter, Text = Clean(report.Text), report.Version,
            copy = copies ? new { report.Path, report.Browser, report.Window, report.Language, Log = Clean(report.Log), report.Screenshot } : null
        }, ct);
        if (receipt.Id == Guid.Empty) throw Unavailable();
    }

    internal void Check(Page page, Guid? epoch, long after)
    {
        if (page.Epoch == Guid.Empty || epoch != null && epoch != page.Epoch || page.Position < after ||
            page.Events.Length != Math.Min(100, page.Position - after))
            throw Unavailable(new InvalidDataException("Support's decisions don't continue where this app stopped."));
        foreach (var entry in page.Events)
            if (entry == null || entry.Position != ++after || !Handles(entry.Kind) ||
                !ValidItem(entry.ItemId) || entry.Version.Length is < 1 or > 128 || entry.At == default)
                throw Unavailable(new InvalidDataException($"Support's decision {after} isn't about an item of this app."));
    }

    public async Task SyncAsync(DbContext db, IReportableContent content, CancellationToken ct)
    {
        const string prefix = "support-";
        var cursor = await db.Set<FeedCursor>().SingleOrDefaultAsync(c => c.Feed.StartsWith(prefix), ct);
        Guid? epoch = cursor == null ? null : Guid.ParseExact(cursor.Feed[prefix.Length..], "N");
        var after = cursor?.Position ?? 0;
        var path = "decisions?after=" + after + (epoch == null ? "" : "&epoch=" + epoch);
        var page = await Request<Page>(path, null, ct);
        Check(page, epoch, after);
        if (cursor == null || page.Events.Length > 0)
        {
            await using var transaction = db.Database.IsRelational() ? await db.Database.BeginTransactionAsync(ct) : null;
            // Some adapters use another context for visibility. Only the holder may touch those
            // tables, even when a peer fetched the same page before our transaction started.
            if (db.Database.IsNpgsql())
            {
                var lockName = "support/" + instance;
                await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(hashtextextended({lockName}, 0))", ct);
                var current = await db.Set<FeedCursor>().AsNoTracking().SingleOrDefaultAsync(c => c.Feed.StartsWith(prefix), ct);
                if (current?.Feed != cursor?.Feed || current?.Position != cursor?.Position) return;
            }
            cursor ??= db.Add(new FeedCursor { Feed = prefix + page.Epoch.ToString("N") }).Entity;
            foreach (var entry in page.Events)
            {
                await content.SetHiddenAsync(new ReportDecision(entry.Position, entry.Kind, entry.ItemId, null, entry.Hidden, entry.At), ct);
                cursor.Position = entry.Position;
            }
            await db.SaveChangesAsync(ct);
            if (transaction != null) await transaction.CommitAsync(ct);
        }
        var ack = await Request<Ack>("acknowledge", new { page.Epoch, cursor.Position }, ct);
        if (ack.Epoch != page.Epoch || ack.Acknowledged < cursor.Position) throw Unavailable();
    }
}
