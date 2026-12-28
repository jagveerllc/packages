using System.Globalization;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http;

namespace Jagveer.Platform.Runtime.Measurement;

/// <summary>
/// A visit to the website by someone who accepted analytics there, in cookies that only the app's own host gets. Times are Unix seconds.
/// </summary>
/// <param name="Client">The random numbers with which Google's tag on the website knows the browser.</param>
/// <param name="Session">Those of the visit.</param>
/// <param name="Until">When the app forgets the visit: after half an hour, or when the choice ends.</param>
/// <param name="ChoiceUntil">When the website asks again.</param>
/// <param name="First">Nothing was counted in this browser since the choice.</param>
internal sealed record Visit(string Client, long Session, long Until, long ChoiceUntil, bool First)
{
    // jv-analytics.js on the website writes the same formats.
    private const string Choice = "__Host-jv-consent";
    private const string Context = "__Host-jv-ga";
    private const string Counted = "__Host-jv-activation";
    private const long LongestChoice = 180 * 86400;
    private const long LongestVisit = 1800;

    /// <summary>The visit in the request's cookies. Null when anything about it is unclear, such as a cookie that is there twice.</summary>
    public static Visit? Read(HttpRequest request, string stream, long now)
    {
        var cookies = request.Headers.Cookie.SelectMany(line => (line ?? "").Split(';', StringSplitOptions.TrimEntries)).ToLookup(
            cookie => cookie.Split('=')[0], cookie => cookie[(cookie.IndexOf('=') + 1)..], StringComparer.Ordinal);
        return cookies[Choice].Count() == 1 && cookies[Context].Count() == 1 && cookies[Counted].Count() <= 1
            ? Parse(stream, now, cookies[Choice].Single(), cookies[Context].Single(), cookies[Counted].SingleOrDefault())
            : null;
    }

    public static Visit? Parse(string stream, long now, string choice, string context, string? counted = null)
    {
        if (choice.Split('.') is not ["v1", "yes", var choiceEnd] || context.Split('.') is not ["v1", var id, var left, var right, var session, var end] ||
            id != stream || Number(left) is null || Number(right) is null || Number(session) is not { } visit || visit >= 1L << 53 ||
            Number(choiceEnd) is not { } choiceUntil || choiceUntil <= now || choiceUntil > now + LongestChoice ||
            Number(end) is not { } until || until <= now || until > now + LongestVisit)
            return null;
        return new($"{left}.{right}", visit, Math.Min(choiceUntil, until), choiceUntil, counted != Mark(stream, choiceUntil));
    }

    /// <summary>Whether the browser asks not to be followed. Then the choice doesn't count.</summary>
    public static bool IsRefused(HttpRequest request) =>
        request.Headers["DNT"].Any(value => value != "0") || request.Headers["Sec-GPC"].Any(value => value != "0");

    public void Store(HttpResponse response, string choice, string context)
    {
        response.Cookies.Append(Choice, choice, Cookie(Until));
        response.Cookies.Append(Context, context, Cookie(Until));
    }

    /// <summary>So that the first action after a choice is counted as one. It says nothing about the person.</summary>
    public void MarkCounted(HttpResponse response, string stream) =>
        response.Cookies.Append(Counted, Mark(stream, ChoiceUntil), Cookie(ChoiceUntil, httpOnly: true));

    public static void Forget(HttpResponse response)
    {
        foreach (var name in (string[])[Choice, Context, Counted]) response.Cookies.Delete(name, Cookie(0));
    }

    public HttpRequestMessage Message(MeasurementOptions settings, string product, string action) => new(HttpMethod.Post,
        $"https://www.google-analytics.com/mp/collect?measurement_id={settings.MeasurementId}&api_secret={settings.ApiSecret}")
    {
        // With a time of engagement, as in Google's examples: reports such as Realtime can leave out an event without one.
        Content = JsonContent.Create(new
        {
            client_id = Client, consent = new { ad_user_data = "DENIED", ad_personalization = "DENIED" },
            events = (First ? new[] { action, "activation" } : [action]).Select(name =>
                new { name, @params = new { session_id = Session, engagement_time_msec = 1, product } })
        })
    };

    private static string Mark(string stream, long choiceUntil) => $"v1.{stream}.{choiceUntil}";

    private static CookieOptions Cookie(long until, bool httpOnly = false) => new()
    {
        Path = "/", Secure = true, HttpOnly = httpOnly, SameSite = SameSiteMode.Lax, Expires = DateTimeOffset.FromUnixTimeSeconds(until)
    };

    private static long? Number(string text) =>
        long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number > 0 ? number : null;
}
