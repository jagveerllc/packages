using System.Security.Cryptography;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Outbound;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Jagveer.Platform.Runtime.Channels;

/// <summary>Posts what happens to the channels that people set up.</summary>
public interface IChannels
{
    /// <summary>
    /// Posts this to the owner's channel, if it has one that wants the event. It becomes part of the change that the app is
    /// about to save: <c>SaveChangesAsync</c> of the same context sends it off.
    /// </summary>
    Task PostAsync(Guid ownerId, ChannelMessage message, CancellationToken ct);

    /// <summary>Removes the owner's channel at once, with what it hasn't posted. For an owner that is being erased.</summary>
    Task RemoveAsync(Guid ownerId, CancellationToken ct);
}

/// <summary>What a person wants of a channel. No <paramref name="Address"/> keeps the one there is.</summary>
internal sealed record ChannelChange(string? Format, string? Address, string[]? Events, bool Enabled = true);

internal sealed class Channels<TContext>(
    TContext db, AppSecret secret, OutboundHttp http, TimeProvider clock, ILogger<Channels<TContext>> logger)
    : IChannels where TContext : DbContext
{
    /// <summary>What Teams takes in an hour. Nobody reads more in a chat.</summary>
    internal const int MaxAnHour = 100;

    private const int MaxAddress = 2000;

    /// <summary>How long to wait after each try that failed: about seventeen hours together, then the post is given up.</summary>
    internal static readonly TimeSpan[] Waits =
        [TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30), TimeSpan.FromHours(2), TimeSpan.FromHours(5), TimeSpan.FromHours(10)];

    public async Task PostAsync(Guid ownerId, ChannelMessage message, CancellationToken ct)
    {
        if (await FindAsync(ownerId, ct) is not { Enabled: true } channel || !channel.Events.Contains(message.Event)) return;
        var now = clock.GetUtcNow();
        var hourAgo = now.AddHours(-1);
        if (await db.Set<ChannelPost>().CountAsync(x => x.ReceiverId == channel.Id && x.CreatedAt > hourAgo, ct) >= MaxAnHour)
        {
            logger.LogWarning("Channel {ChannelId} had {Max} posts in an hour. The rest is left out", channel.Id, MaxAnHour);
            // At once, so that the app's own change doesn't depend on this row.
            await db.Set<Channel>().Where(x => x.Id == channel.Id).ExecuteUpdateAsync(set => set.SetProperty(x => x.LastFailedAt, now)
                .SetProperty(x => x.LastError, $"There were more than {MaxAnHour} posts in an hour. The rest was left out."), ct);
            return;
        }
        db.Add(new ChannelPost { ReceiverId = channel.Id, Message = ChannelFormat.Store(message), CreatedAt = now, SendAfter = now });
    }

    public Task RemoveAsync(Guid ownerId, CancellationToken ct) => db.Set<Channel>().Where(x => x.OwnerId == ownerId).ExecuteDeleteAsync(ct);

    public Task<Channel?> FindAsync(Guid ownerId, CancellationToken ct) => db.Set<Channel>().SingleOrDefaultAsync(x => x.OwnerId == ownerId, ct);

    public async Task<Channel> SaveAsync(ChannelOwner owner, ChannelChange change, CancellationToken ct)
    {
        if (!ChannelFormat.All.Contains(change.Format)) throw new RuleException(400, $"The format is one of {string.Join(", ", ChannelFormat.All)}.");
        if (change.Events?.FirstOrDefault(name => !owner.Events.Contains(name)) is { } unknown) throw new RuleException(400, $"There is no event “{unknown}”.");

        var channel = await FindAsync(owner.Id, ct);
        var address = string.IsNullOrWhiteSpace(change.Address) ? null : change.Address.Trim();
        // The old address would get what it can't read, and a chat's address isn't a server that checks signatures.
        if (address is null && channel?.Format != change.Format) throw new RuleException(400, "Enter the address to post to.");
        if (address is not null && Refuse(address) is { } refusal) throw new RuleException(400, refusal);

        if (channel is null)
        {
            db.Add(channel = new Channel { OwnerId = owner.Id });
            channel.Secret = Protector(channel).Protect(ChannelFormat.NewSecret());
        }
        if (address is not null)
        {
            channel.Address = Protector(channel).Protect(address);
            channel.AddressHint = $"{new Uri(address).IdnHost}/…{address[^4..]}";
            channel.LastError = null;
        }
        // What waits was meant for the address and the events of before.
        if (address is not null || !change.Enabled) await ForgetPostsAsync(channel.Id, ct);
        (channel.Format, channel.Events, channel.Enabled, channel.ChangedAt) = (change.Format!, change.Events ?? [], change.Enabled, clock.GetUtcNow());
        await db.SaveChangesAsync(ct);
        return channel;
    }

    public async Task<Channel> RenewSecretAsync(Channel channel, CancellationToken ct)
    {
        channel.Secret = Protector(channel).Protect(ChannelFormat.NewSecret());
        channel.ChangedAt = clock.GetUtcNow();
        await db.SaveChangesAsync(ct);
        return channel;
    }

    /// <summary>What a receiver of signed posts needs to check them. A chat has no use for it.</summary>
    public string? SecretOf(Channel channel)
    {
        try
        {
            return channel.Format == ChannelFormat.Signed ? Protector(channel).Unprotect(channel.Secret) : null;
        }
        catch (CryptographicException)
        {
            return null; // The app has another App:SigningSecret now. A new secret for the channel helps.
        }
    }

    /// <summary>Posts one message now, and keeps in the channel what came of it. True when it went through.</summary>
    public async Task<bool> SendAsync(Channel channel, ChannelPost post, CancellationToken ct)
    {
        string? error;
        TimeSpan? wait = null;
        var gone = false;
        try
        {
            var protector = Protector(channel);
            var response = await http.SendAsync(
                ChannelFormat.Write(post, channel.Format, protector.Unprotect(channel.Address), protector.Unprotect(channel.Secret), clock.GetUtcNow()), ct);
            error = response.IsSuccess ? null : Error(response);
            wait = response.RetryAfter;
            // Slack answers 404 when somebody removed the address. A server of one's own may only be restarting.
            gone = (int)response.Status == 410 || (int)response.Status == 404 && channel.Format != ChannelFormat.Signed;
        }
        catch (OutboundException ex)
        {
            error = ex.Message;
        }
        catch (CryptographicException)
        {
            (error, gone) = ("The address can't be read any more. Enter it again.", true);
        }

        var now = clock.GetUtcNow();
        if (error is null)
        {
            post.SendAfter = null;
            (channel.LastPostedAt, channel.LastError) = (now, null);
        }
        else
        {
            if (gone) post.SendAfter = null;
            else post.TryLater(now, Waits, wait);
            (channel.LastFailedAt, channel.LastError) = (now, OutgoingText.Line(gone ? $"{error} Nothing more is posted there." : error, 500));
            if (gone) channel.Enabled = false;
            // The address is a secret, so not even its host is in the log.
            logger.LogWarning("Channel {ChannelId} didn't take a post at attempt {Attempt}{Outcome}", channel.Id, post.Attempts,
                gone ? ", and is off now" : post.SendAfter is null ? ", which was the last" : "");
        }
        return error is null;
    }

    public Task ForgetPostsAsync(Guid channelId, CancellationToken ct) =>
        db.Set<ChannelPost>().Where(x => x.ReceiverId == channelId && x.SendAfter != null).ExecuteDeleteAsync(ct);

    private IDataProtector Protector(Channel channel) => secret.CreateProtector($"channel:{channel.Id}");

    private string? Refuse(string address) =>
        address.Length > MaxAddress ? $"The address can't be longer than {MaxAddress} characters." : http.CheckReceiver(address);

    /// <summary>With the first line of the answer, where a chat says what is wrong.</summary>
    private static string Error(OutboundResponse response)
    {
        var line = OutgoingText.Line(response.Text.TrimStart().Split('\n', 2)[0], 200);
        return $"{response.Url.Host} answered {(int)response.Status}{(line.Length == 0 || line[0] == '<' ? "." : $": {line}")}";
    }
}
