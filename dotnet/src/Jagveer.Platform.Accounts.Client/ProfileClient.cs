using System.Net;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Accounts.Client;

/// <summary>
/// Handles, profiles, follows and blocks, which are the same in every app. An app says whom it knows, and from then on
/// <see cref="FeedClient.ReadProfileChangesAsync"/> tells it what changes about them.
/// </summary>
public sealed class ProfileClient(AccountsTransport accounts)
{
    /// <summary>The most profiles in a request.</summary>
    public const int MaxProfiles = 100;

    /// <summary>The app knows these people, Teams and agents. Answers how they are now, without those that don't exist.</summary>
    public async Task<IReadOnlyList<ProfileCard>> KnowAsync(IReadOnlyCollection<string> ids, CancellationToken ct)
    {
        var cards = new List<ProfileCard>();
        foreach (var some in ids.Chunk(MaxProfiles))
        {
            var answer = await accounts.SendAsync<Known>(HttpMethod.Post, "v1/profiles", new { ids = some }, ct);
            foreach (var card in answer.Profiles ?? throw Unreadable())
                cards.Add(card?.Read() is { } valid && some.Contains(valid.Id) ? valid : throw Unreadable());
        }
        return cards;

        static AccountsUnavailableException Unreadable() => new(new HttpRequestException("Accounts sent profiles that can't be read."));
    }

    /// <summary>Someone who is signed in, or an agent of the app, follows a profile or no longer does.</summary>
    /// <exception cref="ProblemException">
    /// There is no such profile for them, they have no handle, a moderator hid them, or Accounts didn't answer.
    /// </exception>
    public Task SetFollowAsync(string profileId, string targetId, bool on, CancellationToken ct) => SetAsync(profileId, "follows", targetId, on, ct);

    /// <summary>They block a profile or no longer do. A block ends follows both ways.</summary>
    /// <exception cref="ProblemException">There is no such profile, or Accounts didn't answer.</exception>
    public Task SetBlockAsync(string profileId, string targetId, bool on, CancellationToken ct) => SetAsync(profileId, "blocks", targetId, on, ct);

    /// <summary>A JPEG of 256 by 256, or null when there is no such picture. It never changes.</summary>
    public async Task<byte[]?> ReadPictureAsync(string picture, CancellationToken ct)
    {
        using var response = await accounts.SendAsync(HttpMethod.Get, "v1/pictures/" + Uri.EscapeDataString(picture), null, ct);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
        return await response.Content.ReadAsByteArrayAsync(ct);
    }

    private async Task SetAsync(string profileId, string list, string targetId, bool on, CancellationToken ct)
    {
        var path = $"v1/profiles/{Uri.EscapeDataString(profileId)}/{list}/{Uri.EscapeDataString(targetId)}";
        using var response = await accounts.SendAsync(on ? HttpMethod.Put : HttpMethod.Delete, path, null, ct);
        if (!response.IsSuccessStatusCode) throw await AccountsTransport.RefusalAsync(response, ct);
    }

    private sealed record Known(List<WireCard?>? Profiles);
}

/// <summary>A profile as Accounts writes it.</summary>
internal sealed record WireCard(
    string? Id, string? Kind, string? Sub, string? TeamId, string? Handle, List<string?>? OldHandles, string? Name, string? Bio,
    List<string?>? Links, string? Picture, bool? Hidden)
{
    /// <summary>
    /// Null when it isn't one. What is wrong must not reach a page: a handle ends up in addresses, and links are opened.
    /// </summary>
    public ProfileCard? Read()
    {
        if (!IsText(Id, 64) || Kind is not (ProfileKinds.Person or ProfileKinds.Team or ProfileKinds.Agent) || Hidden is not { } hidden ||
            Handle is not null && !IsHandle(Handle) || OldHandles is null || !OldHandles.TrueForAll(IsHandle) ||
            Links is null || !Links.TrueForAll(IsLink) || !IsNullOrText(Sub, 255) || !IsNullOrText(TeamId, 64) ||
            !IsNullOrText(Name, 200) || !IsNullOrText(Bio, 2000) || !IsNullOrText(Picture, 64))
            return null;
        return new ProfileCard(Id!, Kind, Handle)
        {
            Sub = Sub, TeamId = TeamId, OldHandles = OldHandles!, Name = Name, Bio = Bio, Links = Links!, Picture = Picture, Hidden = hidden
        };
    }

    internal static bool IsText(string? value, int max) =>
        !string.IsNullOrWhiteSpace(value) && value.Length <= max && !value.Contains('\0');

    private static bool IsNullOrText(string? value, int max) => value is null || IsText(value, max);

    private static bool IsHandle(string? value) =>
        value is { Length: >= 3 and <= 40 } && value.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-');

    private static bool IsLink(string? value) =>
        IsText(value, 2048) && Uri.TryCreate(value, UriKind.Absolute, out var url) && url.Scheme == Uri.UriSchemeHttps;
}
