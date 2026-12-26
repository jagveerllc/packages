using Jagveer.Platform.Contracts;
using Jagveer.Platform.Contracts.Formats;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Database;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Keys;

/// <param name="Prefix">How each key of the app starts.</param>
/// <param name="Scopes">What a key can be allowed to do. Each has the first.</param>
internal sealed record ApiKeySettings(string Prefix, IReadOnlyList<string> Scopes);

/// <summary>What a person fills in.</summary>
public sealed record NewApiKey(string? Name, IReadOnlyList<string>? Scopes, int? ExpiresInDays);

/// <param name="Owner">Whose key it is, for those who see everyone's.</param>
/// <param name="Mine">The reader's own.</param>
public sealed record ApiKeyView(Guid Id, string Name, string Prefix, IReadOnlyList<string> Scopes,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? LastUsedAt, string? Owner, bool Mine)
{
    /// <summary>Whether the owner's current membership, role and plan permit the key. Revocation is independent.</summary>
    public bool Available { get; init; } = true;
}

/// <param name="Secret">The key. Nobody sees it again.</param>
public sealed record MadeApiKey(string Secret, ApiKeyView Key);

/// <summary>The keys that people made. Only the app's rules (<see cref="IApiKeyRules"/>) know who may do what in a workspace.</summary>
public sealed class ApiKeys
{
    private const int MaxName = 80;
    private const int MaxDays = 365;
    private const int UsualDays = 90;

    /// <summary>For each person in each workspace. It keeps lists short, so two made at once may pass it.</summary>
    private const int MaxKeys = 20;

    /// <summary>How long an expired key stays in the list, so that its owner sees why a script stopped.</summary>
    internal static readonly TimeSpan KeepExpired = TimeSpan.FromDays(30);

    private static readonly TimeSpan UsePrecision = TimeSpan.FromMinutes(1);

    private readonly DbContext _db;
    private readonly IApiKeyRules _rules;
    private readonly ApiKeySettings _settings;
    private readonly TimeProvider _clock;
    private readonly InstanceConfiguration _instance;

    internal ApiKeys(AccountsDb db, IApiKeyRules rules, ApiKeySettings settings, TimeProvider clock, InstanceConfiguration instance) =>
        (_db, _rules, _settings, _clock, _instance) = (db.Context, rules, settings, clock, instance);

    private IQueryable<ApiKey> Keys => _db.Set<ApiKey>().AsNoTracking();

    /// <summary>
    /// A key that still works, for something that was started with it and goes on without it. What its person may do now is for
    /// the app, as always.
    /// </summary>
    public Task<ApiKey?> FindAsync(Guid id, CancellationToken ct)
    {
        var now = _clock.GetUtcNow();
        if (!_instance.Enabled(ApiKeySetup.Feature)) return Task.FromResult<ApiKey?>(null);
        return Keys.SingleOrDefaultAsync(key => key.Id == id && key.ExpiresAt > now, ct);
    }

    internal async Task<ApiKey?> UseAsync(string? secret, CancellationToken ct)
    {
        if (!SecretTokens.IsWellFormed(secret, _settings.Prefix)) return null;
        var (hash, now) = (SecretTokens.Hash(secret!), _clock.GetUtcNow());
        if (await Keys.SingleOrDefaultAsync(key => key.Hash == hash && key.ExpiresAt > now, ct) is not { } key) return null;
        var before = now - UsePrecision;
        if (key.LastUsedAt is null || key.LastUsedAt <= before)
            await Keys.Where(x => x.Id == key.Id && (x.LastUsedAt == null || x.LastUsedAt <= before))
                .ExecuteUpdateAsync(set => set.SetProperty(x => x.LastUsedAt, now), ct);
        return key;
    }

    /// <summary>The newest first, with those that expired lately.</summary>
    internal async Task<IReadOnlyList<ApiKeyView>> ListAsync(string sub, string workspace, CancellationToken ct)
    {
        var permit = await PermitAsync(sub, workspace, making: false, ct);
        var keys = await SeenBy(sub, permit).OrderByDescending(key => key.CreatedAt).ThenBy(key => key.Id).ToListAsync(ct);
        var names = permit.ManagesAll ? await _rules.ReadNamesAsync([.. keys.Select(key => key.Subject).Distinct()], ct) : null;
        // Find the current permit once per owner. The per-owner key count is enforced only by MakeAsync.
        var now = _clock.GetUtcNow();
        var owners = new Dictionary<string, KeyPermit?>(StringComparer.Ordinal);
        foreach (var owner in keys.Where(key => _instance.Enabled(ApiKeySetup.Feature) && key.ExpiresAt > now).Select(key => key.Subject).Distinct())
        {
            try
            {
                owners[owner] = await _rules.FindAsync(owner, workspace, making: true, ct);
            }
            catch (ProblemException ex) when (ex.Status is 401 or 402 or 403 or 404)
            {
                owners[owner] = null;
            }
        }
        return [.. keys.Select(key => View(key, sub, names) with
        {
            Available = key.ExpiresAt > now && owners.GetValueOrDefault(key.Subject) is { } owner && owner.WorkspaceId == key.WorkspaceId
                && !key.Scopes.Except(owner.Scopes).Any()
        })];
    }

    internal async Task<MadeApiKey> MakeAsync(string sub, string workspace, NewApiKey wish, CancellationToken ct)
    {
        var name = ShownText.Clean(wish.Name, MaxName) ??
            throw new RuleException(400, $"Name the key, in 1 to {MaxName} characters that everyone can see.");
        var wanted = wish.Scopes ?? [_settings.Scopes[0]];
        if (!wanted.Contains(_settings.Scopes[0]) || wanted.Except(_settings.Scopes).Any())
            throw new RuleException(400, $"The scopes are {string.Join(", ", _settings.Scopes)}. Every key has {_settings.Scopes[0]}.");
        var days = wish.ExpiresInDays ?? UsualDays;
        if (days is < 1 or > MaxDays) throw new RuleException(400, $"A key expires after 1 to {MaxDays} days.");

        var permit = await PermitAsync(sub, workspace, making: true, ct);
        if (wanted.Except(permit.Scopes).Any()) throw new ScopeNotAllowedException([.. _settings.Scopes.Where(permit.Scopes.Contains)]);
        var now = _clock.GetUtcNow();
        if (await Keys.CountAsync(key => key.Subject == sub && key.WorkspaceId == permit.WorkspaceId && key.ExpiresAt > now, ct) >= MaxKeys)
            throw new TooManyApiKeysException(MaxKeys);

        var secret = SecretTokens.Create(_settings.Prefix);
        var made = new ApiKey
        {
            Id = Guid.CreateVersion7(now), Subject = sub, WorkspaceId = permit.WorkspaceId, Name = name,
            Prefix = secret[..(_settings.Prefix.Length + 6)], Hash = SecretTokens.Hash(secret),
            Scopes = [.. _settings.Scopes.Where(wanted.Contains)], CreatedAt = now, ExpiresAt = now.AddDays(days)
        };
        await _db.AddIfNewAsync(made, ct);
        await _rules.LogAsync(made, revoked: false, sub, ct);
        return new(secret, View(made, sub, null));
    }

    /// <summary>It stops working at once.</summary>
    internal async Task RevokeAsync(string sub, string workspace, Guid id, CancellationToken ct)
    {
        var permit = await PermitAsync(sub, workspace, making: false, ct);
        var key = await SeenBy(sub, permit).SingleOrDefaultAsync(key => key.Id == id, ct) ?? throw new RuleException(404, "This key is gone already.");
        if (await Keys.Where(x => x.Id == id).ExecuteDeleteAsync(ct) == 1) await _rules.LogAsync(key, revoked: true, sub, ct);
    }

    private async Task<KeyPermit> PermitAsync(string sub, string workspace, bool making, CancellationToken ct) =>
        await _rules.FindAsync(sub, workspace, making, ct) ?? throw new RuleException(404);

    private IQueryable<ApiKey> SeenBy(string sub, KeyPermit permit) =>
        Keys.Where(key => key.WorkspaceId == permit.WorkspaceId && (permit.ManagesAll || key.Subject == sub));

    private static ApiKeyView View(ApiKey key, string reader, IReadOnlyDictionary<string, string>? names) =>
        new(key.Id, key.Name, key.Prefix, key.Scopes, key.CreatedAt, key.ExpiresAt, key.LastUsedAt,
            names?.GetValueOrDefault(key.Subject), key.Subject == reader);
}
