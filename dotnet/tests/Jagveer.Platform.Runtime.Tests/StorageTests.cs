using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;
using Google.Cloud.Storage.V1;
using Jagveer.Platform.Runtime.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class StorageTests : IAsyncLifetime
{
    private readonly Bucket _bucket = new();

    public Task InitializeAsync() => _bucket.StartAsync();
    public async Task DisposeAsync() => await _bucket.DisposeAsync();

    [Theory]
    [InlineData(StorageProvider.S3)]
    [InlineData(StorageProvider.Gcs)]
    public async Task BothStoresKeepReadAndDeleteTheSameWay(StorageProvider provider)
    {
        var store = Store(provider);
        var content = new byte[300_000];
        Random.Shared.NextBytes(content);

        // A name that has to be encoded in an address, and a stream that was read before: all of it is stored.
        const string key = "files/one team/ä+b.png";
        var stream = new MemoryStream(content) { Position = 2 };
        await store.PutAsync(key, stream, "image/png", default);
        Assert.Equal("image/png", _bucket.Objects[key].Type);
        Assert.True(stream.CanRead, "the caller disposes what it passed");
        await using (var read = await store.OpenReadAsync(key, default))
        {
            using var copy = new MemoryStream();
            await read.CopyToAsync(copy);
            Assert.Equal(content, copy.ToArray());
        }

        // More than one page of a listing.
        foreach (var name in new[] { "files/one team/1", "files/one team/2", "files/one team/3", "files/other/1" })
            await store.PutAsync(name, new MemoryStream([1]), "text/plain", default);
        await store.DeletePrefixAsync("files/one team/", default);
        Assert.Equal(["files/other/1"], _bucket.Objects.Keys);
        await store.DeletePrefixAsync("files/one team/", default);
        await Assert.ThrowsAsync<ArgumentException>(() => store.DeletePrefixAsync("", default));

        await store.DeleteAsync("files/other/1", default);
        await store.DeleteAsync("files/other/1", default);
        Assert.Empty(_bucket.Objects);
    }

    [Fact]
    public async Task DeletingEndsWhereAStoreGoesOnListingWhatIsDeleted()
    {
        _bucket.Holds = true;
        var store = Store(StorageProvider.S3);
        foreach (var name in new[] { "a/1", "a/2", "a/3" }) await store.PutAsync(name, new MemoryStream([1]), "text/plain", default);
        await store.DeletePrefixAsync("a/", default);
        Assert.Equal(["a/1", "a/2", "a/3"], _bucket.Deleted.Order());
    }

    [Theory]
    [InlineData(StorageProvider.S3)]
    [InlineData(StorageProvider.Gcs)]
    public async Task WhateverFailsIsStorageUnavailableAndSaysNothingOfTheStore(StorageProvider provider)
    {
        var store = Store(provider);
        var missing = await Assert.ThrowsAsync<StorageUnavailableException>(() => store.OpenReadAsync("files/gone", default));
        Assert.Equal((502, "storage-unavailable", "The file is missing from the object store."), (missing.Status, missing.Code, missing.Message));

        _bucket.Refuses = true;
        Func<Task>[] calls =
        [
            () => store.PutAsync("files/1", new MemoryStream([1]), "text/plain", default), () => store.OpenReadAsync("files/1", default),
            () => store.DeleteAsync("files/1", default), () => store.DeletePrefixAsync("files/", default)
        ];
        foreach (var call in calls)
        {
            var refused = await Assert.ThrowsAsync<StorageUnavailableException>(call);
            Assert.StartsWith("The object store couldn't ", refused.Message);
            Assert.DoesNotContain("secret detail", refused.Message);
        }

        // Somebody who goes away isn't a failure of the store.
        using var gone = new CancellationTokenSource();
        await gone.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => store.OpenReadAsync("files/1", gone.Token));
    }

    [Fact]
    public async Task ALargeFileHasTheTimeToBeSentAndAStoreThatDoesntAnswerIsUnavailable()
    {
        _bucket.Takes = TimeSpan.FromSeconds(1);
        using var store = new S3ObjectStore(Options.Create(Settings(StorageProvider.S3)), NullLogger<S3ObjectStore>.Instance)
        {
            AnswerTimeout = TimeSpan.FromMilliseconds(200)
        };
        await store.PutAsync("files/large", new MemoryStream(new byte[2_000_000]), "text/plain", default);
        Assert.Equal(2_000_000, _bucket.Objects["files/large"].Bytes.Length);

        await Assert.ThrowsAsync<StorageUnavailableException>(() => store.PutAsync("files/small", new MemoryStream([1]), "text/plain", default));
        await Assert.ThrowsAsync<StorageUnavailableException>(() => store.OpenReadAsync("files/large", default));
    }

    [Fact]
    public async Task GoogleCredentialsThatArentThereYetAreAskedForAgain()
    {
        var tries = 0;
        using var store = new GcsObjectStore(Options.Create(Settings(StorageProvider.Gcs)), NullLogger<GcsObjectStore>.Instance,
            _ => ++tries == 1 ? throw new InvalidOperationException("no metadata server") : Task.FromResult(Google()));
        await Assert.ThrowsAsync<StorageUnavailableException>(() => store.DeleteAsync("files/1", default));
        await store.DeleteAsync("files/1", default);
        await store.DeleteAsync("files/1", default);
        Assert.Equal(2, tries);
    }

    [Fact]
    public async Task WithoutSettingsFilesStayInTheDatabase()
    {
        await using var services = Services();
        Assert.False(services.GetRequiredService<IOptions<StorageOptions>>().Value.UsesObjects);
        var store = services.GetRequiredService<IObjectStore>();
        await Assert.ThrowsAsync<StorageUnavailableException>(() => store.OpenReadAsync("files/1", default));
    }

    [Theory]
    [InlineData("s3", "Storage:S3:Bucket", "files", null)]
    [InlineData("gcs", "Storage:Gcs:Bucket", "files", null)]
    [InlineData("s3", null, null, "Storage:Provider=s3 requires Storage:S3:Bucket.")]
    [InlineData("gcs", null, null, "Storage:Provider=gcs requires Storage:Gcs:Bucket.")]
    [InlineData("7", null, null, "Storage:Provider must be database, s3 or gcs.")]
    [InlineData("database", "Storage:MaxFileBytes", "0", "Storage:MaxFileBytes must be between 1 and 104857600.")]
    [InlineData("database", "Storage:MaxFileBytes", "104857601", "Storage:MaxFileBytes must be between 1 and 104857600.")]
    [InlineData("s3", "Storage:S3:ServiceUrl", "minio:9000", "Storage:S3:ServiceUrl must be an absolute http or https URL, not 'minio:9000'.")]
    [InlineData("s3", "Storage:S3:AccessKeyId", "key",
        "Storage:S3:AccessKeyId and Storage:S3:SecretAccessKey must be set together (or neither, for the default credentials).")]
    public void UnusableSettingsStopTheStart(string provider, string? name, string? value, string? problem)
    {
        var settings = new List<(string, string?)> { ("Storage:Provider", provider) };
        if (name is not null) settings.Add((name, value));
        using var services = Services([.. settings]);
        if (problem is null)
        {
            Assert.True(services.GetRequiredService<IOptions<StorageOptions>>().Value.UsesObjects);
            Assert.NotNull(services.GetRequiredService<IObjectStore>());
        }
        else
        {
            var error = Assert.Throws<OptionsValidationException>(() => services.GetRequiredService<IStartupValidator>().Validate());
            Assert.Contains(problem, error.Failures);
        }
    }

    private static ServiceProvider Services(params (string Key, string? Value)[] settings) => new ServiceCollection()
        .AddLogging()
        .AddStorage(new ConfigurationBuilder().AddInMemoryCollection(settings.ToDictionary(s => s.Key, s => s.Value)).Build())
        .BuildServiceProvider();

    private StorageOptions Settings(StorageProvider provider) => new()
    {
        Provider = provider,
        Gcs = { Bucket = Bucket.Name },
        S3 = { Bucket = Bucket.Name, ServiceUrl = _bucket.Url, ForcePathStyle = true, AccessKeyId = "key", SecretAccessKey = "secret" }
    };

    private StorageClient Google() =>
        new StorageClientBuilder { BaseUri = $"{_bucket.Url}/storage/v1/", UnauthenticatedAccess = true }.Build();

    private IObjectStore Store(StorageProvider provider) => provider == StorageProvider.S3
        ? new S3ObjectStore(Options.Create(Settings(provider)), NullLogger<S3ObjectStore>.Instance)
        : new GcsObjectStore(Options.Create(Settings(provider)), NullLogger<GcsObjectStore>.Instance, _ => Task.FromResult(Google()));

    /// <summary>A bucket in memory that answers the calls both stores make, as S3 does and as Google does. Its pages hold two.</summary>
    private sealed class Bucket : IAsyncDisposable
    {
        public const string Name = "uploads";
        private WebApplication _app = null!;

        public ConcurrentDictionary<string, (byte[] Bytes, string Type)> Objects { get; } = new();
        public ConcurrentBag<string> Deleted { get; } = [];
        public bool Refuses { get; set; }

        /// <summary>Goes on listing what was deleted, as a store with versions or a lock may.</summary>
        public bool Holds { get; set; }

        /// <summary>How long it takes to answer.</summary>
        public TimeSpan Takes { get; set; }

        public string Url => _app.Urls.Single();

        public async Task StartAsync()
        {
            var builder = WebApplication.CreateSlimBuilder();
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            // Google's client packs the announcement of an upload.
            builder.Services.AddRequestDecompression();
            _app = builder.Build();
            _app.UseRequestDecompression();
            _app.Run(AnswerAsync);
            await _app.StartAsync();
        }

        public ValueTask DisposeAsync() => _app.DisposeAsync();

        private async Task AnswerAsync(HttpContext http)
        {
            await Task.Delay(Takes, http.RequestAborted);
            // 403 is an answer that neither SDK tries again.
            var path = http.Request.Path.Value!;
            await (Refuses ? Results.Text("secret detail", statusCode: 403).ExecuteAsync(http)
                : path.StartsWith("/upload/", StringComparison.Ordinal) || path.StartsWith("/storage/", StringComparison.Ordinal) ? GoogleAsync(http, path)
                : S3Async(http, path));
        }

        private async Task GoogleAsync(HttpContext http, string path)
        {
            var query = http.Request.Query;
            // A slash in a name is sent encoded, and stays so in the path.
            var key = path.Split("/o/", 2) is [_, var rest] ? Uri.UnescapeDataString(rest) : null;
            var answer = http.Request.Method switch
            {
                // An upload is announced with its name and type, then sent to the address in the answer.
                "POST" => await AnnounceAsync(),
                "PUT" => await KeepAsync(),
                "DELETE" => Objects.TryRemove(key!, out _) ? Results.NoContent() : Results.NotFound(),
                _ when key is not null => Read(key),
                _ => List()
            };
            await answer.ExecuteAsync(http);

            async Task<IResult> AnnounceAsync()
            {
                var about = await JsonSerializer.DeserializeAsync<JsonElement>(http.Request.Body);
                http.Response.Headers.Location =
                    $"{Url}/upload/?name={Uri.EscapeDataString(about.GetProperty("name").GetString()!)}&type={Uri.EscapeDataString(about.GetProperty("contentType").GetString()!)}";
                return Results.Ok();
            }

            async Task<IResult> KeepAsync()
            {
                using var body = new MemoryStream();
                await http.Request.Body.CopyToAsync(body);
                Objects[query["name"]!] = (body.ToArray(), query["type"]!);
                // The client compares this with what it sent.
                var checksum = new byte[4];
                BinaryPrimitives.WriteUInt32BigEndian(checksum, ~body.ToArray().Aggregate(~0u, BitOperations.Crc32C));
                return Results.Json(new { name = (string?)query["name"], crc32c = Convert.ToBase64String(checksum) });
            }

            IResult List()
            {
                var from = query["pageToken"].ToString();
                var names = Names(query["prefix"]!).Where(name => string.CompareOrdinal(name, from) > 0).Take(2).ToList();
                return Results.Json(new { items = names.Select(name => new { name }), nextPageToken = names.Count == 2 ? names[^1] : null });
            }
        }

        private async Task S3Async(HttpContext http, string path)
        {
            var key = path[(Name.Length + 2)..];
            var answer = http.Request.Method switch
            {
                "PUT" => await KeepAsync(),
                "DELETE" => Delete(),
                _ when key.Length > 0 => Read(key),
                _ => List()
            };
            await answer.ExecuteAsync(http);

            IResult Delete()
            {
                Deleted.Add(key);
                if (!Holds) Objects.TryRemove(key, out _);
                return Results.NoContent();
            }

            IResult List()
            {
                var from = http.Request.Query["continuation-token"].ToString();
                var names = Names(http.Request.Query["prefix"]!).Where(name => string.CompareOrdinal(name, from) > 0).Take(2).ToList();
                var next = names.Count == 2 ? $"<IsTruncated>true</IsTruncated><NextContinuationToken>{names[^1]}</NextContinuationToken>" : "";
                return Results.Text($"<ListBucketResult>{next}{string.Concat(names.Select(name => $"<Contents><Key>{name}</Key></Contents>"))}</ListBucketResult>", "application/xml");
            }

            async Task<IResult> KeepAsync()
            {
                using var body = new MemoryStream();
                await http.Request.Body.CopyToAsync(body);
                Objects[key] = (Unchunk(body.ToArray()), http.Request.ContentType!);
                return Results.Ok();
            }
        }

        // Without TLS the SDK sends a body in signed pieces: their length in hex and their signature, the bytes, and an empty one.
        private static byte[] Unchunk(byte[] body)
        {
            using var content = new MemoryStream();
            for (var at = 0; ;)
            {
                var line = body.AsSpan(at).IndexOf("\r\n"u8);
                var length = int.Parse(Encoding.ASCII.GetString(body, at, line).Split(';')[0], NumberStyles.HexNumber, CultureInfo.InvariantCulture);
                if (length == 0) return content.ToArray();
                content.Write(body, at + line + 2, length);
                at += line + 2 + length + 2;
            }
        }

        private IResult Read(string key) => Objects.TryGetValue(key, out var found) ? Results.Bytes(found.Bytes, found.Type) : Results.NotFound();

        private IEnumerable<string> Names(string prefix) =>
            Objects.Keys.Where(name => name.StartsWith(prefix, StringComparison.Ordinal)).Order(StringComparer.Ordinal);
    }
}
