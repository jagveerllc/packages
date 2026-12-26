using Jagveer.Platform.Contracts.Problems;

namespace Jagveer.Platform.Runtime.Storage;

/// <summary>The bucket that <c>Storage:Provider</c> names. Its keys are the app's.</summary>
/// <exception cref="StorageUnavailableException">Every method: not configured, unreachable or failed.</exception>
public interface IObjectStore
{
    /// <summary>Stores the whole stream, wherever it was read to. The caller disposes it.</summary>
    Task PutAsync(string key, Stream content, string contentType, CancellationToken cancellationToken);

    /// <summary>The object's bytes as they arrive, in a stream that the caller disposes.</summary>
    Task<Stream> OpenReadAsync(string key, CancellationToken cancellationToken);

    /// <summary>Deletes the object. One that is already gone is fine, so work that stopped halfway can run again.</summary>
    Task DeleteAsync(string key, CancellationToken cancellationToken);

    /// <summary>Deletes every object whose key starts with the prefix. None is fine.</summary>
    Task DeletePrefixAsync(string prefix, CancellationToken cancellationToken);
}

/// <summary>502 <c>storage-unavailable</c>: the object store isn't configured, can't be reached, or failed.</summary>
public sealed class StorageUnavailableException(string detail)
    : ProblemException("storage-unavailable", 502, "File storage unavailable", detail);

/// <summary>
/// The object store while <c>Storage:Provider</c> is <c>database</c>. Only a file from before the provider was changed can
/// still ask for it.
/// </summary>
internal sealed class NoObjectStore : IObjectStore
{
    public Task PutAsync(string key, Stream content, string contentType, CancellationToken cancellationToken) => throw Unavailable();
    public Task<Stream> OpenReadAsync(string key, CancellationToken cancellationToken) => throw Unavailable();
    public Task DeleteAsync(string key, CancellationToken cancellationToken) => throw Unavailable();
    public Task DeletePrefixAsync(string prefix, CancellationToken cancellationToken) => throw Unavailable();

    private static StorageUnavailableException Unavailable() =>
        new("This file is in an object store, but Storage:Provider is database on this server.");
}
