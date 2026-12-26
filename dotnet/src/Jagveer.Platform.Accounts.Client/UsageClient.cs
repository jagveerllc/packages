using System.Net;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>What became of a charge that Accounts answered.</summary>
public enum ChargeOutcome
{
    /// <summary>Charged now, or by an earlier try with the same quantity.</summary>
    Charged,

    /// <summary>Accounts won't charge this, now or later: the hold was given back, charged with another quantity, or is gone.</summary>
    Refused
}

/// <summary>
/// Usage that a workspace pays for: hold an estimate before the work, then charge what was used or give the hold back.
/// Every call can be repeated. A <see cref="UsageUnavailableException"/> means that nobody knows, so try the same call again.
/// </summary>
public sealed class UsageClient(AccountsTransport accounts, string product, TimeProvider clock)
{
    private const string Reservations = "v1/usage/reservations";

    /// <summary>Holds usage for work that is about to start.</summary>
    /// <param name="idempotencyKey">Names the work in the app. The same key gives the same hold.</param>
    /// <exception cref="UsageLimitException">The workspace has nothing left.</exception>
    /// <exception cref="UsageForbiddenException">This person can't use what is charged.</exception>
    /// <exception cref="ProductNotIncludedException">The workspace doesn't have the app.</exception>
    /// <exception cref="UsageRejectedException">A mistake in the setup, such as a meter Accounts doesn't know.</exception>
    /// <exception cref="UsageUnavailableException">Accounts didn't answer, so nothing may start.</exception>
    public async Task<UsageReservation> ReserveAsync(
        string workspaceId, string accountSub, string meter, decimal quantity, string idempotencyKey, CancellationToken ct)
    {
        var request = new UsageRequest(workspaceId, product, accountSub, meter, quantity, idempotencyKey);
        using var response = await PostAsync(Reservations, request, ct);
        if (response.IsSuccessStatusCode)
            return await AccountsTransport.ReadAsync<UsageReservation>(response, AccountsTransport.Json, ct) is
                { ReservationId.Length: > 0, ExpiresAt: { } expires } hold && expires > clock.GetUtcNow() && IsId(hold.ReservationId)
                ? hold
                : throw Unavailable(response, "with a reservation that can't be used");

        var refusal = await AccountsTransport.ReadRefusalAsync(response, ct);
        throw refusal switch
        {
            { Status: 402 } => new UsageLimitException(refusal.Detail, refusal.Links),
            { OfTheApp: true } or { Status: >= 500 or 408 or 429 } => new UsageUnavailableException(refusal.AsException()),
            { Status: 403, Code: "product-not-included" } => new ProductNotIncludedException(),
            { Status: 403 } => new UsageForbiddenException(refusal.Detail),
            _ => new UsageRejectedException(refusal.Code, refusal.AsException())
        };
    }

    /// <summary>Charges what was used, also when it is more than was held or the hold has expired.</summary>
    /// <exception cref="UsageUnavailableException">Try again with the same quantity.</exception>
    public async Task<ChargeOutcome> CommitAsync(string reservationId, decimal quantity, CancellationToken ct)
    {
        using var response = await PostAsync(Path(reservationId, "commit"), new { quantity }, ct);
        if (response.IsSuccessStatusCode)
            return await AccountsTransport.ReadAsync<Receipt>(response, AccountsTransport.Json, ct) is { ChargedUsd.Length: > 0 }
                ? ChargeOutcome.Charged
                : throw Unavailable(response, "without a receipt");
        var refusal = await AccountsTransport.ReadRefusalAsync(response, ct);
        return refusal is { OfTheApp: false, Status: 400 or 404 or 409 }
            ? ChargeOutcome.Refused
            : throw new UsageUnavailableException(refusal.AsException());
    }

    /// <summary>Gives back what is held. Nothing is charged. Nothing happens when the hold is already gone.</summary>
    /// <exception cref="UsageUnavailableException">Try again, or let the hold expire.</exception>
    public async Task ReleaseAsync(string reservationId, CancellationToken ct)
    {
        using var response = await PostAsync(Path(reservationId, "release"), null, ct);
        if (!response.IsSuccessStatusCode && response.StatusCode is not (HttpStatusCode.NotFound or HttpStatusCode.Conflict))
            throw new UsageUnavailableException((await AccountsTransport.ReadRefusalAsync(response, ct)).AsException());
    }

    /// <summary>
    /// Keeps a hold for up to 15 more minutes from now, two hours in all. Returns when it expires, or null when it can't
    /// be kept any longer. What was used can still be charged then.
    /// </summary>
    /// <exception cref="UsageUnavailableException">Try again before the hold expires.</exception>
    public async Task<DateTimeOffset?> ExtendAsync(string reservationId, int minutes, CancellationToken ct)
    {
        using var response = await PostAsync(Path(reservationId, "extend"), new { minutes }, ct);
        if (response.StatusCode is HttpStatusCode.Conflict or HttpStatusCode.NotFound) return null;
        if (!response.IsSuccessStatusCode)
            throw new UsageUnavailableException((await AccountsTransport.ReadRefusalAsync(response, ct)).AsException());
        return (await AccountsTransport.ReadAsync<UsageReservation>(response, AccountsTransport.Json, ct))?.ExpiresAt ??
            throw Unavailable(response, "without the new expiry");
    }

    private async Task<HttpResponseMessage> PostAsync(string path, object? body, CancellationToken ct)
    {
        try
        {
            return await accounts.SendAsync(HttpMethod.Post, path, body, ct);
        }
        catch (AccountsUnavailableException ex)
        {
            throw new UsageUnavailableException(ex.InnerException);
        }
    }

    private static string Path(string id, string action) => IsId(id)
        ? $"{Reservations}/{Uri.EscapeDataString(id)}/{action}"
        : throw new ArgumentException("That isn't the ID of a reservation.", nameof(id));

    private static bool IsId(string id) => !string.IsNullOrWhiteSpace(id) && id is not ("." or "..");

    private static UsageUnavailableException Unavailable(HttpResponseMessage response, string how) =>
        new(new HttpRequestException($"Accounts answered {how}.", null, response.StatusCode));

    private sealed record Receipt(string? ChargedUsd);
}
