using System.Security.Cryptography;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Contracts.Notifications;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Database;
using Jagveer.Platform.Runtime.Outbound;
using Jagveer.Platform.Runtime.SignIn;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Push;

/// <summary>Tells people on their devices what happens, also while the app is closed.</summary>
public interface IPush
{
    /// <summary>
    /// Shows the entry on every device where this person asked for it. It becomes part of the change that the app is about to
    /// save: <c>SaveChangesAsync</c> of the same context sends it off. The entry waits up to half an hour, so a job that works
    /// for someone long after they were here asks <c>WorkspaceRefresh</c> first whether they may still see it.
    /// </summary>
    /// <param name="sub">The person's ID in Accounts.</param>
    Task PostAsync(string sub, NotificationItem item, CancellationToken ct);

    /// <summary>
    /// The IDs in Accounts of everyone with a device, as a part of the app's own query. For a job that finds what is new for
    /// each person, so that it looks only at those who are told.
    /// </summary>
    IQueryable<string> People { get; }
}

/// <summary>The routes of <see cref="PushSetup.MapPush"/>, without the app's context in their types.</summary>
internal interface IPushDevices
{
    /// <summary>What a browser needs to know of this app before it takes anything from it.</summary>
    string Key { get; }

    Task AddAsync(string sub, PushSubscription subscription, CancellationToken ct);

    Task RemoveAsync(string sub, string? endpoint, CancellationToken ct);
}

internal sealed class Push<TContext>(
    TContext db, AppSecret secret, OutboundHttp http, InstanceConfiguration instance, AppInstance app, TimeProvider clock, ILogger<Push<TContext>> logger)
    : IPush, IPushDevices where TContext : DbContext
{
    /// <summary>The setting <c>Features:push</c>.</summary>
    internal const string Feature = "push";

    internal const int MaxDevices = 10;

    /// <summary>More than this in an hour is noise, and the notifications page has it all.</summary>
    internal const int MaxAnHour = 30;

    /// <summary>
    /// A device where nobody opened the app for so long may be lost, or a shared computer that somebody left. The page adds it
    /// again when the person comes back.
    /// </summary>
    internal static readonly TimeSpan Unused = TimeSpan.FromDays(30);

    private const int MaxAddress = 2000;

    /// <summary>After that it is old news.</summary>
    internal static readonly TimeSpan[] Waits = [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30)];

    public string Key
    {
        get
        {
            using var key = secret.KeyPair("push");
            return PushFormat.PublicKey(key);
        }
    }

    private bool IsOn => instance.Features.GetValueOrDefault(Feature);

    public IQueryable<string> People
    {
        get
        {
            var on = IsOn;
            return db.Set<PushDevice>().Where(_ => on).Select(x => x.Subject);
        }
    }

    public async Task PostAsync(string sub, NotificationItem item, CancellationToken ct)
    {
        if (!IsOn) return;
        var now = clock.GetUtcNow();
        var hourAgo = now.AddHours(-1);
        var devices = await db.Set<PushDevice>()
            .Where(x => x.Subject == sub && db.Set<PushPost>().Count(post => post.ReceiverId == x.Id && post.CreatedAt > hourAgo) < MaxAnHour)
            .Select(x => x.Id).ToListAsync(ct);
        foreach (var device in devices) db.Add(new PushPost { ReceiverId = device, Message = PushFormat.Store(item), CreatedAt = now, SendAfter = now });
    }

    public async Task AddAsync(string sub, PushSubscription subscription, CancellationToken ct)
    {
        if (subscription.Endpoint is not { Length: <= MaxAddress } address || http.CheckReceiver(address) is not null || !PushFormat.AreKeys(subscription.Keys))
            throw new RuleException(400, "This browser's address for notifications can't be used.");
        var (hash, stored, now) = (SecretTokens.Hash(address), Protector.Protect(PushFormat.Store(subscription)), clock.GetUtcNow());
        // The device of somebody else who signed out without it, or its keys changed.
        if (!await ReplaceAsync() &&
            !await db.AddIfNewAsync(new PushDevice { Subject = sub, AddressHash = hash, Subscription = stored, ChangedAt = now }, ct))
            await ReplaceAsync(); // Another tab was faster.
        var kept = db.Set<PushDevice>().Where(x => x.Subject == sub).OrderByDescending(x => x.ChangedAt).ThenBy(x => x.Id).Select(x => x.Id).Take(MaxDevices);
        await db.Set<PushDevice>().Where(x => x.Subject == sub && !kept.Contains(x.Id)).ExecuteDeleteAsync(ct);

        async Task<bool> ReplaceAsync()
        {
            // What waits for the device is for whoever had it before.
            await db.Set<PushPost>().Where(x => db.Set<PushDevice>().Any(device => device.Id == x.ReceiverId && device.AddressHash == hash && device.Subject != sub))
                .ExecuteDeleteAsync(ct);
            return await db.Set<PushDevice>().Where(x => x.AddressHash == hash).ExecuteUpdateAsync(set => set
                .SetProperty(x => x.Subject, sub).SetProperty(x => x.Subscription, stored).SetProperty(x => x.ChangedAt, now), ct) > 0;
        }
    }

    public Task RemoveAsync(string sub, string? endpoint, CancellationToken ct)
    {
        var hash = SecretTokens.Hash(endpoint ?? "");
        return db.Set<PushDevice>().Where(x => x.Subject == sub && x.AddressHash == hash).ExecuteDeleteAsync(ct);
    }

    /// <summary>Sends one entry now, and forgets a device that takes nothing from this app any more. True when it went through.</summary>
    public async Task<bool> SendAsync(PushDevice device, PushPost post, CancellationToken ct)
    {
        TimeSpan? wait = null;
        var gone = false;
        try
        {
            using var key = secret.KeyPair("push");
            var response = await http.SendAsync(
                PushFormat.Write(post, PushFormat.Read(Protector.Unprotect(device.Subscription)), key, app.PublicUrl, clock.GetUtcNow()), ct);
            if (response.IsSuccess)
            {
                post.SendAfter = null;
                return true;
            }
            wait = response.RetryAfter;
            // The browser was removed or doesn't want any more, or App:SigningSecret is another one now. In that case the page
            // asks the browser again when the person comes back.
            gone = (int)response.Status is >= 400 and < 500 and not (408 or 413 or 429);
            logger.LogWarning("{Service} answered {Status} for push device {DeviceId}{Outcome}", response.Url.Host, (int)response.Status, device.Id,
                gone ? ", which is forgotten now" : "");
        }
        catch (OutboundException ex)
        {
            gone = !ex.MayWorkLater;
            logger.LogWarning("Push device {DeviceId} can't be reached: {Reason}", device.Id, ex.Message);
        }
        catch (CryptographicException)
        {
            gone = true; // The app has another secret now.
        }
        if (gone) db.Remove(device);
        else post.TryLater(clock.GetUtcNow(), Waits, wait);
        return false;
    }

    private IDataProtector Protector => secret.CreateProtector("push");
}
