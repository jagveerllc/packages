using System.Net;
using Google;
using Google.Apis.Auth.OAuth2;
using Google.Apis.Auth.OAuth2.Responses;
using Google.Cloud.Storage.V1;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Storage;

/// <summary>
/// <see cref="IObjectStore"/> on a Google Cloud Storage bucket. The credentials load on first use, and a failed load isn't
/// kept, so a metadata server that isn't ready when the process starts is asked again on the next call. The SDK's own
/// message goes to the log only.
/// </summary>
internal sealed class GcsObjectStore : IObjectStore, IDisposable
{
    private static readonly TimeSpan AnswerTimeout = TimeSpan.FromSeconds(30);

    private readonly string _bucket;
    private readonly ILogger<GcsObjectStore> _logger;
    private readonly Func<CancellationToken, Task<StorageClient>> _create;
    private readonly SemaphoreSlim _creating = new(1, 1);
    private volatile StorageClient? _client;

    [ActivatorUtilitiesConstructor]
    public GcsObjectStore(IOptions<StorageOptions> options, ILogger<GcsObjectStore> logger) : this(options, logger, CreateClientAsync)
    {
    }

    internal GcsObjectStore(IOptions<StorageOptions> options, ILogger<GcsObjectStore> logger, Func<CancellationToken, Task<StorageClient>> create)
    {
        _bucket = options.Value.Gcs.Bucket ?? throw new InvalidOperationException("Storage:Gcs:Bucket is required");
        _logger = logger;
        _create = create;
    }

    public Task PutAsync(string key, Stream content, string contentType, CancellationToken cancellationToken) =>
        CallAsync("store", key, cancellationToken, client =>
            client.UploadObjectAsync(_bucket, key, contentType, content, cancellationToken: cancellationToken));

    // The object's media URL read as a stream. The SDK's own download writes into a stream, which would hold a whole file in
    // memory for each person downloading.
    public Task<Stream> OpenReadAsync(string key, CancellationToken cancellationToken) =>
        CallAsync<Stream>("read", key, cancellationToken, async client =>
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(AnswerTimeout);
            var url = $"{client.Service.BaseUri}b/{Uri.EscapeDataString(_bucket)}/o/{Uri.EscapeDataString(key)}?alt=media";
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            var response = await client.Service.HttpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            try
            {
                if (!response.IsSuccessStatusCode)
                    throw new GoogleApiException("storage", $"HTTP {(int)response.StatusCode}") { HttpStatusCode = response.StatusCode };
                return new ObjectReadStream(await response.Content.ReadAsStreamAsync(cancellationToken), response);
            }
            catch
            {
                response.Dispose();
                throw;
            }
        });

    public Task DeleteAsync(string key, CancellationToken cancellationToken) =>
        CallAsync("delete", key, cancellationToken, async client =>
        {
            try
            {
                await client.DeleteObjectAsync(_bucket, key, cancellationToken: cancellationToken);
            }
            catch (GoogleApiException ex) when (ex.HttpStatusCode == HttpStatusCode.NotFound)
            {
                // Already gone.
            }
            return true;
        });

    public async Task DeletePrefixAsync(string prefix, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(prefix); // Everything in the bucket begins with nothing.
        await CallAsync("list", prefix, cancellationToken, async client =>
        {
            await foreach (var item in client.ListObjectsAsync(_bucket, prefix).WithCancellation(cancellationToken))
                await DeleteAsync(item.Name, cancellationToken);
            return true;
        });
    }

    public void Dispose()
    {
        _client?.Dispose();
        _creating.Dispose();
    }

    private static async Task<StorageClient> CreateClientAsync(CancellationToken cancellationToken) =>
        await StorageClient.CreateAsync(await GoogleCredential.GetApplicationDefaultAsync(cancellationToken));

    private async Task<StorageClient> ClientAsync(CancellationToken cancellationToken)
    {
        if (_client is { } ready) return ready;
        await _creating.WaitAsync(cancellationToken);
        try
        {
            return _client ??= await _create(cancellationToken);
        }
        finally
        {
            _creating.Release();
        }
    }

    private async Task<T> CallAsync<T>(string action, string key, CancellationToken cancellationToken, Func<StorageClient, Task<T>> call)
    {
        try
        {
            return await call(await ClientAsync(cancellationToken));
        }
        catch (GoogleApiException ex) when (ex.HttpStatusCode == HttpStatusCode.NotFound && action == "read")
        {
            _logger.LogError("Stored file {StorageKey} is missing from bucket {Bucket}", key, _bucket);
            throw new StorageUnavailableException("The file is missing from the object store.");
        }
        catch (Exception ex) when (ex is GoogleApiException or HttpRequestException or IOException or InvalidOperationException or TokenResponseException
                                       || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            _logger.LogWarning("Couldn't {Action} {StorageKey} in bucket {Bucket}: {Message}", action, key, _bucket, ex.Message);
            throw new StorageUnavailableException($"The object store couldn't {action} the file.");
        }
    }
}
