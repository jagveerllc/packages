using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http;

namespace Jagveer.Platform.Runtime.OutsideAccounts;

/// <summary>What <see cref="OAuthProvider.SignInUrl"/> needs of a sign-in that starts.</summary>
public sealed record SignInTicket(string State, string Verifier);

/// <summary>The person is back from the service.</summary>
/// <param name="Purpose">What the app said when they left. Check again whether they may do it.</param>
/// <param name="Code">Null when they didn't agree, or when the service had a problem.</param>
public sealed record SignInReturn<T>(T Purpose, string? Code, string Verifier);

/// <summary>
/// The way to a service's sign-in page and back. What it is for stays in an encrypted cookie of this browser, for ten
/// minutes. The service sees only a random number, so nobody can finish a sign-in that somebody else began.
/// </summary>
public sealed class OutsideSignIn(AppSecret secret, TimeProvider clock)
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);

    private readonly IDataProtector _protector = secret.CreateProtector("outside-sign-in");

    /// <param name="callback">The whole address the service sends the browser back to. The cookie goes only there.</param>
    /// <param name="purpose">Who is connecting an account, and for what.</param>
    public SignInTicket Start<T>(HttpContext context, string provider, string callback, T purpose)
    {
        var ticket = new SignInTicket(Random(), Random());
        var trip = JsonSerializer.Serialize(new Trip<T>(provider, ticket, purpose, clock.GetUtcNow() + Lifetime));
        context.Response.Cookies.Append(Cookie(provider), _protector.Protect(trip), Options(callback, Lifetime));
        return ticket;
    }

    /// <summary>
    /// For the address that the service sends the browser back to. Null when this browser didn't begin the sign-in, or began
    /// it too long ago. A sign-in comes back once.
    /// </summary>
    public SignInReturn<T>? Return<T>(HttpContext context, string provider, string callback)
    {
        var cookie = context.Request.Cookies[Cookie(provider)];
        if (cookie is null) return null;
        context.Response.Cookies.Delete(Cookie(provider), Options(callback));

        Trip<T>? trip;
        try
        {
            trip = JsonSerializer.Deserialize<Trip<T>>(_protector.Unprotect(cookie));
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException)
        {
            return null;
        }

        var query = context.Request.Query;
        if (trip is null || trip.Provider != provider || trip.Until <= clock.GetUtcNow() || !Same(query["state"].ToString(), trip.Ticket.State)) return null;
        var code = query["error"].Count == 0 ? query["code"].ToString() : "";
        return new SignInReturn<T>(trip.Purpose, code.Length is > 0 and <= 4096 ? code : null, trip.Ticket.Verifier);
    }

    private static string Cookie(string provider) => "connect-" + provider;

    private static CookieOptions Options(string callback, TimeSpan? lifetime = null)
    {
        var url = new Uri(callback);
        return new CookieOptions
        {
            HttpOnly = true, Secure = url.Scheme == Uri.UriSchemeHttps, SameSite = SameSiteMode.Lax, Path = url.AbsolutePath,
            MaxAge = lifetime, IsEssential = true
        };
    }

    private static string Random() => System.Buffers.Text.Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    private static bool Same(string left, string right) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(left), Encoding.UTF8.GetBytes(right));

    private sealed record Trip<T>(string Provider, SignInTicket Ticket, T Purpose, DateTimeOffset Until);
}
