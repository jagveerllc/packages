using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Accounts;

/// <summary>People whose account was deleted. <c>UseAccounts()</c> refuses them, so an app rarely asks itself.</summary>
public interface IDeletedAccounts
{
    Task<bool> ContainsAsync(string sub, CancellationToken ct);
}

internal sealed class DeletedAccounts<TContext>(TContext db) : IDeletedAccounts where TContext : DbContext
{
    public Task<bool> ContainsAsync(string sub, CancellationToken ct) =>
        db.Set<DeletedAccount>().AnyAsync(x => x.Subject == sub, ct);
}
