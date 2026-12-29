using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Profiles;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Reports;

// Only the private Support service attests the acting reviewer. Never use a browser's identity or
// a link supplied in an HTTP header to gain access to an otherwise private item.
internal static class ItemVerification
{
    private const int MaxBytes = 4096;
    // Sole: the installation has one reviewer, who then also decides about that person's own content.
    private sealed record Lookup(string Kind, string ItemId, string Reviewer, bool Sole = false);
    private static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        AllowDuplicateProperties = false, PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow, MaxDepth = 2,
        RespectRequiredConstructorParameters = true, RespectNullableAnnotations = true
    };

    private static readonly HashSet<string> Forbidden = new(StringComparer.OrdinalIgnoreCase)
        { "Authorization", "Proxy-Authorization", "Cookie", "Origin", "Referer" };
    private static readonly HashSet<string> ServiceHeaders = new(StringComparer.OrdinalIgnoreCase)
    {
        "X-Instance-Key", "X-Request-ID", "X-Real-IP", "X-Forwarded-For", "X-Forwarded-Host",
        "X-Forwarded-Proto", "X-Forwarded-Port", "X-Forwarded-Prefix",
        "X-Original-For", "X-Original-Host", "X-Original-Proto", "X-Original-Prefix"
    };
    private static bool ForbiddenHeader(string name) => Forbidden.Contains(name) ||
        name.StartsWith("Sec-Fetch-", StringComparison.OrdinalIgnoreCase) ||
        name.StartsWith("X-", StringComparison.OrdinalIgnoreCase) && !ServiceHeaders.Contains(name);

    private static bool Text(string? value, int max) =>
        !string.IsNullOrWhiteSpace(value) && value.Length <= max && value.Trim() == value && !value.Any(char.IsControl);

    public static async Task<IResult> VerifyAsync(HttpContext context, string instance, SupportBridge bridge)
    {
        context.Response.Headers.CacheControl = "private, no-store";
        var request = context.Request;
        var credentials = request.Headers["X-Instance-Key"];
        if (credentials.Count != 1 || credentials[0] is not { } supplied || !bridge.Authenticates(instance, supplied) ||
            context.User.Identities.Any(i => i.IsAuthenticated) || request.Headers.Keys.Any(ForbiddenHeader) ||
            request.QueryString.HasValue || !request.HasJsonContentType() || request.ContentLength > MaxBytes)
            return Results.NotFound();

        var ct = context.RequestAborted;
        var bytes = new byte[MaxBytes + 1];
        var length = await request.Body.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false, ct);
        if (length > MaxBytes) return Results.NotFound();
        Lookup? lookup;
        try { lookup = JsonSerializer.Deserialize<Lookup>(bytes.AsSpan(0, length), Strict); }
        catch (JsonException) { return Results.NotFound(); }
        if (lookup == null || !bridge.Handles(lookup.Kind) || ProfileReports.Has(lookup.Kind) ||
            !SupportBridge.ValidItem(lookup.ItemId) || !Text(lookup.Reviewer, 255))
            return Results.NotFound();

        try
        {
            var content = context.RequestServices.GetRequiredService<IReportableContent>();
            var item = await content.CopyForReviewAsync(lookup.Kind, lookup.ItemId, lookup.Reviewer, ct);
            if (item == null || item.Kind != lookup.Kind || item.Id != lookup.ItemId || !Text(item.Version, 128) ||
                item.Author is not { } author || (author.Sub == null) == (author.WorkspaceId == null) ||
                author.Sub != null && (!Text(author.Sub, 255) || author.Sub.StartsWith("workspace/", StringComparison.Ordinal) ||
                    author.Sub == lookup.Reviewer && !lookup.Sole) || author.WorkspaceId != null && !Text(author.WorkspaceId, 64))
                return Results.NotFound();

            var accounts = context.RequestServices.GetRequiredService<AccountsTransport>();
            if (!lookup.Sole && !await SupportBridge.IndependentAsync(accounts, lookup.Reviewer, author, ct))
                return Results.NotFound();

            return Results.Json(new
            {
                kind = item.Kind, itemId = item.Id, version = item.Version,
                author = author.Sub ?? "workspace/" + author.WorkspaceId
            });
        }
        catch (ProblemException ex) when (ex.Status is 400 or 401 or 403 or 404) { return Results.NotFound(); }
        catch (ProblemException) { return Results.StatusCode(StatusCodes.Status503ServiceUnavailable); }
    }
}
