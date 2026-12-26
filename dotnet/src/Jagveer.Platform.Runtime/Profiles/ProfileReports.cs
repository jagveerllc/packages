using System.Security.Cryptography;
using System.Text.Json;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Microsoft.EntityFrameworkCore;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>
/// Reports of a profile or an agent, which are the same in every app: the app's <see cref="IReportableContent"/> has only
/// what is its own. A moderator's decision comes with the profile.
/// </summary>
internal sealed class ProfileReports(ProfileDirectory directory, ProfileClient accounts, AppInstance app)
{
    private const string ProfileKind = "profile";
    private const string AgentKind = "agent";

    public static bool Has(string kind) => kind is ProfileKind or AgentKind;

    public async Task<ReportedItem?> CopyAsync(string kind, string id, string reporterSub, CancellationToken ct)
    {
        var viewer = await directory.FindIdAsync(reporterSub, ct);
        var profile = await directory.KnownTo(viewer).AsNoTracking()
            .FirstOrDefaultAsync(p => p.Id == id && p.Handle != null && (p.Kind == ProfileKinds.Agent) == (kind == AgentKind), ct);
        if (profile is null) return null;
        var seen = new object?[] { profile.Handle, profile.Name, profile.Bio, profile.Links, profile.Picture };
        return new ReportedItem(kind, id, Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(seen)))[..16],
            $"{app.PublicUrl}/u/{profile.Handle}")
        {
            Title = profile.Name is null ? "@" + profile.Handle : $"{profile.Name} (@{profile.Handle})",
            Text = string.Join('\n', new[] { profile.Bio }.Concat(profile.Links).OfType<string>()) is { Length: > 0 } text ? text : null,
            Images = await PictureAsync(profile.Picture, ct) is { } picture ? [new ReportedImage("image/jpeg", picture)] : []
        };
    }

    private async Task<byte[]?> PictureAsync(string? picture, CancellationToken ct) =>
        picture is null ? null : await accounts.ReadPictureAsync(picture, ct);
}
