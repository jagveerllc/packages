using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Storage;

/// <summary>Where the files that people upload are kept.</summary>
public enum StorageProvider
{
    /// <summary>In the app's own PostgreSQL database. The simplest to host, and it needs no settings.</summary>
    Database,

    /// <summary>Any S3-compatible object store (AWS S3, MinIO, Cloudflare R2).</summary>
    S3,

    /// <summary>A Google Cloud Storage bucket, with the process's own Google credentials (no keys in settings).</summary>
    Gcs
}

/// <summary>The <c>Storage</c> configuration section.</summary>
public sealed class StorageOptions
{
    public const string SectionName = "Storage";
    public const long DefaultMaxFileBytes = 10 * 1024 * 1024;

    /// <summary>Uploads are held in memory while they are checked and stored, so the cap stays modest.</summary>
    public const long LargestMaxFileBytes = 100 * 1024 * 1024;

    public StorageProvider Provider { get; set; } = StorageProvider.Database;

    /// <summary>The largest file accepted, in bytes.</summary>
    public long MaxFileBytes { get; set; } = DefaultMaxFileBytes;

    public S3StorageOptions S3 { get; set; } = new();

    public GcsStorageOptions Gcs { get; set; } = new();

    /// <summary>New files go to an <see cref="IObjectStore"/> rather than PostgreSQL.</summary>
    public bool UsesObjects => Provider is StorageProvider.S3 or StorageProvider.Gcs;
}

/// <summary>
/// <c>Storage:Gcs</c>, used with <c>Storage:Provider=gcs</c>. Credentials are Application Default Credentials: Workload
/// Identity on GKE, or the file named by <c>GOOGLE_APPLICATION_CREDENTIALS</c>.
/// </summary>
public sealed class GcsStorageOptions
{
    public string? Bucket { get; set; }
}

/// <summary><c>Storage:S3</c>, used with <c>Storage:Provider=s3</c>.</summary>
public sealed class S3StorageOptions
{
    /// <summary>The endpoint of a store that isn't AWS, for example <c>http://minio:9000</c>. Empty uses AWS.</summary>
    public string? ServiceUrl { get; set; }

    public string? Bucket { get; set; }

    /// <summary>The bucket's region. Empty uses <c>us-east-1</c>, which most S3-compatible stores accept.</summary>
    public string? Region { get; set; }

    /// <summary>With <see cref="SecretAccessKey"/>. Both empty uses the SDK's default credentials (workload identity).</summary>
    public string? AccessKeyId { get; set; }

    /// <summary>Secret.</summary>
    public string? SecretAccessKey { get; set; }

    /// <summary>Path-style URLs (<c>endpoint/bucket/key</c>), which MinIO and most self-hosted stores need.</summary>
    public bool ForcePathStyle { get; set; }
}

internal sealed class StorageOptionsValidator : IValidateOptions<StorageOptions>
{
    public ValidateOptionsResult Validate(string? name, StorageOptions options)
    {
        var errors = new List<string>();
        if (!Enum.IsDefined(options.Provider))
            errors.Add("Storage:Provider must be database, s3 or gcs.");
        if (options.MaxFileBytes is < 1 or > StorageOptions.LargestMaxFileBytes)
            errors.Add($"Storage:MaxFileBytes must be between 1 and {StorageOptions.LargestMaxFileBytes}.");

        if (options.Provider == StorageProvider.S3)
        {
            var s3 = options.S3;
            if (string.IsNullOrWhiteSpace(s3.Bucket))
                errors.Add("Storage:Provider=s3 requires Storage:S3:Bucket.");
            if (!string.IsNullOrWhiteSpace(s3.ServiceUrl) &&
                (!Uri.TryCreate(s3.ServiceUrl, UriKind.Absolute, out var url) || (url.Scheme != Uri.UriSchemeHttp && url.Scheme != Uri.UriSchemeHttps)))
                errors.Add($"Storage:S3:ServiceUrl must be an absolute http or https URL, not '{s3.ServiceUrl}'.");
            if (string.IsNullOrWhiteSpace(s3.AccessKeyId) != string.IsNullOrWhiteSpace(s3.SecretAccessKey))
                errors.Add("Storage:S3:AccessKeyId and Storage:S3:SecretAccessKey must be set together (or neither, for the default credentials).");
        }

        if (options.Provider == StorageProvider.Gcs && string.IsNullOrWhiteSpace(options.Gcs.Bucket))
            errors.Add("Storage:Provider=gcs requires Storage:Gcs:Bucket.");

        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}
