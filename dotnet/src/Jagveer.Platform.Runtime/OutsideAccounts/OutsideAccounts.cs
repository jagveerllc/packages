using System.Security.Cryptography;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.OutsideAccounts;

/// <summary>An account to connect. The app has checked that <paramref name="ConnectedBy"/> may do this for the owner.</summary>
/// <param name="OwnerId">What it is for in the app: a workspace, or one project or product in it.</param>
/// <param name="Provider">The service, such as <see cref="OAuthProvider.Id"/>.</param>
public sealed record NewOutsideAccount(Guid OwnerId, string Provider, OutsideProfile Profile, Guid ConnectedBy)
{
    /// <summary>What the service gave after a sign-in. It is renewed when needed, and given back when the account is removed.</summary>
    public OAuthTokens? Tokens { get; init; }

    /// <summary>A key that the person made at the service and pasted. It stays theirs: removing the account only forgets it.</summary>
    public string? Key { get; init; }

    /// <summary>When the person wants a pasted key to stop working here.</summary>
    public DateTimeOffset? KeyExpiresAt { get; init; }

    /// <summary>The account it takes the place of, when the owner has only one for this service.</summary>
    public Guid? Replaces { get; init; }
}

/// <summary>A token to call the service with. Printing it doesn't show it.</summary>
public sealed record OutsideToken(Guid AccountId, string Value)
{
    public override string ToString() => $"OutsideToken {{ AccountId = {AccountId} }}";
}

/// <summary>409 <c>connect-again</c>: the service no longer accepts the account, or someone removed it.</summary>
/// <param name="account">The account's name, when it is still there.</param>
public sealed class ConnectAgainException(string? account) : ProblemException(
    "connect-again", 409, "Connect the account again",
    account is null ? "The account isn't connected any more. Connect it again." : $"{account} isn't connected any more. Connect it again.");

/// <summary>
/// The accounts at other services that the app may use. The app decides who may add, use and remove one, and shows the
/// rows of <see cref="OutsideAccount"/> to people. An API key or an assistant should get none of the three.
/// </summary>
public interface IOutsideAccounts
{
    /// <summary>
    /// Stores an account. The same account connected again keeps its ID, and so does one that takes another's place, so what
    /// refers to it goes on working. What the old one had is given back to the service.
    /// </summary>
    Task<OutsideAccount> ConnectAsync(NewOutsideAccount account, CancellationToken ct);

    /// <summary>A token that works now. One that is about to expire is renewed first.</summary>
    /// <exception cref="ConnectAgainException">Someone has to connect the account again.</exception>
    /// <exception cref="OAuthRefusedException">The service gives no new token now. Try later.</exception>
    /// <exception cref="Outbound.OutboundException">The service doesn't answer. Try later.</exception>
    Task<OutsideToken> TokenAsync(Guid accountId, CancellationToken ct);

    /// <summary>
    /// The service answered 401 to this token. Gives another one to try once more. When there is none, or the service refuses
    /// that one too, the account has to be connected again.
    /// </summary>
    /// <exception cref="ConnectAgainException">Someone has to connect the account again.</exception>
    Task<OutsideToken> RenewAsync(OutsideToken refused, CancellationToken ct);

    /// <summary>Forgets an account and gives its tokens back to the service. It doesn't fail when the service is away.</summary>
    Task RemoveAsync(Guid accountId, CancellationToken ct);
}

internal sealed class OutsideAccounts<TContext>(
    IEnumerable<OAuthProvider> providers, AppSecret secret, IServiceScopeFactory scopes, TimeProvider clock,
    ILogger<OutsideAccounts<TContext>> logger) : IOutsideAccounts where TContext : DbContext
{
    /// <summary>A token with less time left is renewed before it is used.</summary>
    internal static readonly TimeSpan Ahead = TimeSpan.FromMinutes(5);

    /// <summary>A new token that is refused this soon won't get better by asking for one more.</summary>
    internal static readonly TimeSpan JustRenewed = TimeSpan.FromMinutes(1);

    private static readonly TimeSpan Patience = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan Look = TimeSpan.FromMilliseconds(250);

    public async Task<OutsideAccount> ConnectAsync(NewOutsideAccount account, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TContext>();
        var row = await db.Set<OutsideAccount>().SingleOrDefaultAsync(x => x.OwnerId == account.OwnerId && x.Provider == account.Provider &&
            x.ExternalId == account.Profile.Id, ct);
        row ??= await db.Set<OutsideAccount>().SingleOrDefaultAsync(x => x.OwnerId == account.OwnerId && x.Provider == account.Provider &&
            x.Id == account.Replaces, ct);
        var before = row is null ? null : Held(row);
        if (row is null) db.Add(row = new OutsideAccount { OwnerId = account.OwnerId, Provider = account.Provider });

        var secrets = Secrets(row.Id);
        var token = account.Tokens?.AccessToken ?? account.Key;
        row.ExternalId = account.Profile.Id;
        row.Name = account.Profile.Name.Length > 200 ? account.Profile.Name[..200] : account.Profile.Name;
        row.Details = account.Profile.Details;
        row.Scopes = account.Tokens?.Scopes;
        row.SignedIn = account.Tokens is not null;
        row.ConnectedBy = account.ConnectedBy;
        row.ConnectedAt = clock.GetUtcNow();
        row.ExpiresAt = account.Tokens is null ? account.KeyExpiresAt : account.Tokens.ExpiresAt;
        row.RefusedAt = row.RefreshedAt = row.RefreshingUntil = null;
        row.Token = token is null ? null : secrets.Protect(token);
        row.RefreshToken = account.Tokens?.RefreshToken is { } refresh ? secrets.Protect(refresh) : null;
        await db.SaveChangesAsync(ct);

        // The same account signed in again often keeps its token, or has one grant for both.
        if (before is not null && before.ExternalId != row.ExternalId) await GiveBackAsync(db, before);
        return row;
    }

    public Task<OutsideToken> TokenAsync(Guid accountId, CancellationToken ct) => GetAsync(accountId, null, ct);

    public Task<OutsideToken> RenewAsync(OutsideToken refused, CancellationToken ct) => GetAsync(refused.AccountId, refused.Value, ct);

    public async Task RemoveAsync(Guid accountId, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TContext>();
        var row = await db.Set<OutsideAccount>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == accountId, ct);
        if (row is null) return;
        var held = Held(row);
        await db.Set<OutsideAccount>().Where(x => x.Id == accountId).ExecuteDeleteAsync(ct);
        if (held is not null) await GiveBackAsync(db, held);
    }

    private async Task<OutsideToken> GetAsync(Guid id, string? refused, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<TContext>();
        while (true)
        {
            var row = await db.Set<OutsideAccount>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct)
                ?? throw new ConnectAgainException(null);
            if (row.RefusedAt is not null || Open(row, row.Token) is not { } token) throw new ConnectAgainException(row.Name);

            var now = clock.GetUtcNow();
            var isNew = row.RefreshedAt > now - JustRenewed;
            var works = token != refused && (row.ExpiresAt is null || row.ExpiresAt > now);
            if (works && (row.ExpiresAt is null || row.ExpiresAt > now + Ahead || isNew)) return new OutsideToken(id, token);

            var provider = Provider(row.Provider);
            if (provider is null || isNew || Open(row, row.RefreshToken) is not { } refreshToken)
            {
                if (works) return new OutsideToken(id, token);
                await RefuseAsync(db, row, ct);
                continue; // Someone may have connected it again just now.
            }

            // One process asks. Many services take a refresh token that comes twice for a stolen one.
            var mine = await Unchanged(db, row).Where(x => x.RefreshingUntil == null || x.RefreshingUntil < now)
                .ExecuteUpdateAsync(set => set.SetProperty(x => x.RefreshingUntil, now + 2 * Patience), ct) == 1;
            if (mine && await RenewAsync(db, row, provider, refreshToken, works)) continue;
            if (works) return new OutsideToken(id, token);
            if (!mine) await Task.Delay(Look, ct);
        }
    }

    /// <summary>Gets a new token and stores it. False when that failed, but the old one still works.</summary>
    private async Task<bool> RenewAsync(TContext db, OutsideAccount row, OAuthProvider provider, string refreshToken, bool works)
    {
        // The caller may leave, but this goes on: a new refresh token that nobody stored is an account lost.
        using var deadline = new CancellationTokenSource(Patience);
        try
        {
            var tokens = await provider.RefreshAsync(refreshToken, deadline.Token);
            var secrets = Secrets(row.Id);
            var token = secrets.Protect(tokens.AccessToken);
            var refresh = tokens.RefreshToken is null ? row.RefreshToken : secrets.Protect(tokens.RefreshToken);
            await Unchanged(db, row).ExecuteUpdateAsync(set => set
                .SetProperty(x => x.Token, token)
                .SetProperty(x => x.RefreshToken, refresh)
                .SetProperty(x => x.ExpiresAt, tokens.ExpiresAt)
                .SetProperty(x => x.Scopes, tokens.Scopes ?? row.Scopes)
                .SetProperty(x => x.RefreshedAt, clock.GetUtcNow())
                .SetProperty(x => x.RefreshingUntil, (DateTimeOffset?)null), CancellationToken.None);
            return true;
        }
        catch (OAuthRefusedException ex) when (ex.Ended)
        {
            await RefuseAsync(db, row, CancellationToken.None);
            return true;
        }
        catch (Exception ex)
        {
            await Unchanged(db, row).ExecuteUpdateAsync(set => set.SetProperty(x => x.RefreshingUntil, (DateTimeOffset?)null), CancellationToken.None);
            if (!works) throw;
            logger.LogWarning(ex, "{Provider} account {AccountId} got no new token yet. The one it has still works", row.Provider, row.Id);
            return false;
        }
    }

    private async Task RefuseAsync(TContext db, OutsideAccount row, CancellationToken ct)
    {
        await Unchanged(db, row).ExecuteUpdateAsync(set => set
            .SetProperty(x => x.RefusedAt, clock.GetUtcNow())
            .SetProperty(x => x.RefreshingUntil, (DateTimeOffset?)null), ct);
        logger.LogInformation("{Provider} account {AccountId} has to be connected again", row.Provider, row.Id);
    }

    /// <summary>The row, if it still has the token that was read. Another process may have renewed or connected it.</summary>
    private static IQueryable<OutsideAccount> Unchanged(TContext db, OutsideAccount row) =>
        db.Set<OutsideAccount>().Where(x => x.Id == row.Id && x.Token == row.Token);

    /// <summary>What a sign-in gave. Null for a pasted key, which is the person's own.</summary>
    private Grant? Held(OutsideAccount row) => row.SignedIn && Open(row, row.Token) is { } token
        ? new Grant(row.Provider, row.ExternalId, new OAuthTokens(token, Open(row, row.RefreshToken)))
        : null;

    private async Task GiveBackAsync(TContext db, Grant grant)
    {
        using var deadline = new CancellationTokenSource(Patience);
        try
        {
            // At many services all sign-ins of an account are one grant. The last owner that uses it ends it. A pasted key
            // is no part of it.
            if (Provider(grant.Provider) is { } provider && !await db.Set<OutsideAccount>().AnyAsync(
                    x => x.SignedIn && x.Provider == grant.Provider && x.ExternalId == grant.ExternalId, deadline.Token))
                await provider.RevokeAsync(grant.Tokens, deadline.Token);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "The access of a removed {Provider} account couldn't be ended there", grant.Provider);
        }
    }

    private OAuthProvider? Provider(string id) => providers.FirstOrDefault(provider => provider.Id == id && provider.Configured);

    /// <summary>Each account has a key of its own, so a token copied to another row can't be read.</summary>
    private IDataProtector Secrets(Guid id) => secret.CreateProtector("outside-accounts", id.ToString());

    private string? Open(OutsideAccount row, string? secret)
    {
        if (secret is null) return null;
        try
        {
            return Secrets(row.Id).Unprotect(secret);
        }
        catch (CryptographicException ex)
        {
            logger.LogError(ex, "The token of {Provider} account {AccountId} can't be read with this server's keys", row.Provider, row.Id);
            return null;
        }
    }

    private sealed record Grant(string Provider, string ExternalId, OAuthTokens Tokens);
}
