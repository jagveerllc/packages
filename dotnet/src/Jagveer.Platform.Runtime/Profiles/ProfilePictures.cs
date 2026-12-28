using Jagveer.Platform.Accounts.Client;
using Microsoft.Extensions.Caching.Memory;

namespace Jagveer.Platform.Runtime.Profiles;

/// <summary>
/// The pictures of profiles, which Accounts has. A list shows many of them to many people, so they stay in memory for some
/// minutes: a picture never changes, a new one has another ID. Whoever asks here has checked that it may be seen.
/// </summary>
internal sealed class ProfilePictures(ProfileClient accounts) : IDisposable
{
    private const long MaxBytes = 16 * 1024 * 1024;
    private static readonly TimeSpan Kept = TimeSpan.FromMinutes(10);

    // One of its own, because the app's has no limit.
    private readonly MemoryCache _cache = new(new MemoryCacheOptions { SizeLimit = MaxBytes });

    public async Task<byte[]?> ReadAsync(string picture, CancellationToken ct)
    {
        if (_cache.TryGetValue(picture, out byte[]? data)) return data;
        data = await accounts.ReadPictureAsync(picture, ct);
        if (data is not null) _cache.Set(picture, data, new MemoryCacheEntryOptions { Size = data.Length, AbsoluteExpirationRelativeToNow = Kept });
        return data;
    }

    public void Dispose() => _cache.Dispose();
}
