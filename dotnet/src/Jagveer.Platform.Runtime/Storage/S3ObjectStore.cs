using System.Net;
using Amazon;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Storage;

/// <summary>
/// <see cref="IObjectStore"/> on any S3-compatible store. Checksums are only sent and checked where S3 requires them, which
/// keeps MinIO, R2 and other stores working with the current SDK. The SDK's own message goes to the log only.
/// </summary>
internal sealed class S3ObjectStore : IObjectStore, IDisposable
{
    /// <summary>The slowest connection that still stores a file. 100 MB may take seven minutes on it.</summary>
    private const double SlowestBytesPerSecond = 250_000;

    private readonly AmazonS3Client _client;
    private readonly string _bucket;
    private readonly ILogger<S3ObjectStore> _logger;

    /// <summary>How long the store may take to answer. A file has the time to be sent on top.</summary>
    internal TimeSpan AnswerTimeout { get; init; } = TimeSpan.FromSeconds(30);

    public S3ObjectStore(IOptions<StorageOptions> options, ILogger<S3ObjectStore> logger)
    {
        var s3 = options.Value.S3;
        _bucket = s3.Bucket ?? throw new InvalidOperationException("Storage:S3:Bucket is required");
        _logger = logger;

        var config = new AmazonS3Config
        {
            ForcePathStyle = s3.ForcePathStyle,
            RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED,
            ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED,
            // The client's own limit includes the time that a file needs to be sent. CallAsync has one for each call.
            Timeout = Timeout.InfiniteTimeSpan,
            MaxErrorRetry = 2
        };
        var region = string.IsNullOrWhiteSpace(s3.Region) ? "us-east-1" : s3.Region;
        if (string.IsNullOrWhiteSpace(s3.ServiceUrl))
        {
            config.RegionEndpoint = RegionEndpoint.GetBySystemName(region);
        }
        else
        {
            config.ServiceURL = s3.ServiceUrl;
            config.AuthenticationRegion = region;
        }

        _client = string.IsNullOrWhiteSpace(s3.AccessKeyId)
            ? new AmazonS3Client(config)
            : new AmazonS3Client(new BasicAWSCredentials(s3.AccessKeyId, s3.SecretAccessKey), config);
    }

    public Task PutAsync(string key, Stream content, string contentType, CancellationToken cancellationToken) =>
        CallAsync("store", key, cancellationToken, ct => _client.PutObjectAsync(new PutObjectRequest
        {
            BucketName = _bucket,
            Key = key,
            InputStream = content,
            ContentType = contentType,
            AutoCloseStream = false
        }, ct), content.CanSeek ? content.Length : StorageOptions.LargestMaxFileBytes);

    public async Task<Stream> OpenReadAsync(string key, CancellationToken cancellationToken)
    {
        var response = await CallAsync("read", key, cancellationToken, ct => _client.GetObjectAsync(_bucket, key, ct));
        return new ObjectReadStream(response.ResponseStream, response);
    }

    public Task DeleteAsync(string key, CancellationToken cancellationToken) =>
        CallAsync("delete", key, cancellationToken, ct => _client.DeleteObjectAsync(_bucket, key, ct));

    public async Task DeletePrefixAsync(string prefix, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(prefix); // Everything in the bucket begins with nothing.
        // Goes through the listing once, so it ends also where a store goes on listing what is deleted. One request deletes one
        // file: deleting many at once needs a checksum that not every store with this API takes.
        string? next = null;
        do
        {
            var from = next;
            var page = await CallAsync("list", prefix, cancellationToken, ct => _client.ListObjectsV2Async(
                new ListObjectsV2Request { BucketName = _bucket, Prefix = prefix, ContinuationToken = from }, ct));
            foreach (var item in page.S3Objects ?? []) await DeleteAsync(item.Key, cancellationToken);
            next = page.IsTruncated == true ? page.NextContinuationToken : null;
        } while (next is not null);
    }

    public void Dispose() => _client.Dispose();

    private async Task<T> CallAsync<T>(
        string action, string key, CancellationToken cancellationToken, Func<CancellationToken, Task<T>> call, long bytes = 0)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(AnswerTimeout + TimeSpan.FromSeconds(bytes / SlowestBytesPerSecond));
        try
        {
            return await call(timeout.Token);
        }
        catch (AmazonS3Exception ex) when (ex.StatusCode == HttpStatusCode.NotFound && action == "read")
        {
            _logger.LogError("Stored file {StorageKey} is missing from bucket {Bucket}", key, _bucket);
            throw new StorageUnavailableException("The file is missing from the object store.");
        }
        catch (Exception ex) when (ex is AmazonServiceException or AmazonClientException or HttpRequestException or IOException or TimeoutException
                                       || (ex is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            _logger.LogWarning("Couldn't {Action} {StorageKey} in bucket {Bucket}: {Message}", action, key, _bucket, ex.Message);
            throw new StorageUnavailableException($"The object store couldn't {action} the file.");
        }
    }
}
