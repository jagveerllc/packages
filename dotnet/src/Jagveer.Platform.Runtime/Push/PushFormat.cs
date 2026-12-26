using System.Buffers.Binary;
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jagveer.Platform.Contracts.Notifications;
using Jagveer.Platform.Runtime.Outbound;

namespace Jagveer.Platform.Runtime.Push;

/// <summary>What a browser gives the page: where to write to it, and what to encrypt with. <c>PushSubscription</c> in the browser.</summary>
internal sealed record PushSubscription(string? Endpoint, PushKeys? Keys);

/// <param name="P256dh">The browser's public key.</param>
/// <param name="Auth">A secret that only the browser and this app have.</param>
internal sealed record PushKeys(string? P256dh, string? Auth);

/// <summary>
/// Writes an entry for one device. It goes through the service of the browser's maker, which can't read it
/// (<see href="https://www.rfc-editor.org/rfc/rfc8291">RFC 8291</see>) and gets a signature that says which app it is from
/// (<see href="https://www.rfc-editor.org/rfc/rfc8292">RFC 8292</see>).
/// </summary>
internal static class PushFormat
{
    private const int KeyLength = 65;
    private const int AuthLength = 16;
    private const int TagLength = 16;

    /// <summary>In bytes, as JSON. The two texts take 2,400 at most, and the encryption 103.</summary>
    private const int MaxUrl = 1400;

    /// <summary>How long the service keeps it for a device that is off.</summary>
    private static readonly TimeSpan Keep = TimeSpan.FromDays(1);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping // It never becomes part of a page.
    };

    /// <summary>
    /// What the worker in the browser reads. A service takes 4 KB, and this is less in any script: without an address that is
    /// too long, the entry leads to the notifications page.
    /// </summary>
    public static string Store(NotificationItem item) => JsonSerializer.Serialize(new
    {
        item.Id, Text = OutgoingText.Line(item.Text, 200),
        Detail = (item.Quote ?? item.Place) is { } detail && !string.IsNullOrWhiteSpace(detail) ? OutgoingText.Line(detail, 200) : null,
        Url = item.Url is { } url && JsonSerializer.SerializeToUtf8Bytes(url, Json).Length <= MaxUrl ? url : null
    }, Json);

    public static string Store(PushSubscription subscription) => JsonSerializer.Serialize(subscription, Json);

    public static PushSubscription Read(string subscription) => JsonSerializer.Deserialize<PushSubscription>(subscription, Json)!;

    /// <summary>Whether these are keys that something can be encrypted with.</summary>
    public static bool AreKeys(PushKeys? keys)
    {
        if (!Is(keys?.P256dh, KeyLength) || !Is(keys?.Auth, AuthLength)) return false;
        try
        {
            using var key = Import(Base64Url.DecodeFromChars(keys!.P256dh));
            return true;
        }
        catch (CryptographicException)
        {
            return false; // Not a point of the curve.
        }

        static bool Is(string? text, int bytes) => text?.Length == Base64Url.GetEncodedLength(bytes) && Base64Url.IsValid(text);
    }

    public static OutboundRequest Write(PushPost post, PushSubscription to, ECDsa app, string publicUrl, DateTimeOffset now)
    {
        using var mine = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var body = Encrypt(Encoding.UTF8.GetBytes(post.Message), to.Keys!, mine, RandomNumberGenerator.GetBytes(16));
        return new OutboundRequest(to.Endpoint!, HttpMethod.Post)
        {
            Content = new ByteArrayContent(body) { Headers = { { "Content-Type", "application/octet-stream" }, { "Content-Encoding", "aes128gcm" } } },
            Headers =
            [
                new("Authorization", $"vapid t={Token(app, new Uri(to.Endpoint!), publicUrl, now)}, k={PublicKey(app)}"),
                new("TTL", ((int)Keep.TotalSeconds).ToString()),
                // A second try replaces the first one where that is still waiting for the device.
                new("Topic", post.Id.ToString("N"))
            ],
            MaxBytes = 64 * 1024
        };
    }

    /// <summary>What a browser has to know to accept posts from this app only.</summary>
    public static string PublicKey(ECDsa app) => Base64Url.EncodeToString(Point(app.ExportParameters(false)));

    /// <param name="mine">A pair of keys for this one message.</param>
    internal static byte[] Encrypt(byte[] text, PushKeys keys, ECDiffieHellman mine, byte[] salt)
    {
        var (theirPoint, myPoint) = (Base64Url.DecodeFromChars(keys.P256dh), Point(mine.ExportParameters(false)));
        using var theirs = Import(theirPoint);
        var secret = HKDF.DeriveKey(HashAlgorithmName.SHA256, mine.DeriveRawSecretAgreement(theirs.PublicKey), 32,
            Base64Url.DecodeFromChars(keys.Auth), [.. "WebPush: info\0"u8, .. theirPoint, .. myPoint]);
        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, secret, 16, salt, [.. "Content-Encoding: aes128gcm\0"u8]);
        var nonce = HKDF.DeriveKey(HashAlgorithmName.SHA256, secret, 12, salt, [.. "Content-Encoding: nonce\0"u8]);

        // salt | record size | length of the key | key | encrypted text and its end mark | tag
        byte[] plain = [.. text, 2];
        var body = new byte[salt.Length + 4 + 1 + KeyLength + plain.Length + TagLength];
        var record = body.AsSpan(salt.Length + 4 + 1 + KeyLength);
        salt.CopyTo(body, 0);
        BinaryPrimitives.WriteInt32BigEndian(body.AsSpan(salt.Length), 4096);
        body[salt.Length + 4] = KeyLength;
        myPoint.CopyTo(body, salt.Length + 5);
        using var cipher = new AesGcm(key, TagLength);
        cipher.Encrypt(nonce, plain, record[..plain.Length], record[plain.Length..]);
        return body;
    }

    /// <summary>Says to one service who this is. It is good for half a day, and the service may write to the app's address.</summary>
    private static string Token(ECDsa app, Uri endpoint, string publicUrl, DateTimeOffset now)
    {
        var claims = JsonSerializer.SerializeToUtf8Bytes(new { aud = endpoint.GetLeftPart(UriPartial.Authority), exp = now.AddHours(12).ToUnixTimeSeconds(), sub = publicUrl });
        var said = $"{Base64Url.EncodeToString("""{"typ":"JWT","alg":"ES256"}"""u8)}.{Base64Url.EncodeToString(claims)}";
        return $"{said}.{Base64Url.EncodeToString(app.SignData(Encoding.ASCII.GetBytes(said), HashAlgorithmName.SHA256))}";
    }

    private static byte[] Point(ECParameters key) => [4, .. key.Q.X!, .. key.Q.Y!];

    private static ECDiffieHellman Import(byte[] point)
    {
        if (point.Length != 65 || point[0] != 0x04)
            throw new CryptographicException("An uncompressed P-256 point is required.");
        return ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = point[1..33], Y = point[33..] }
        });
    }
}
