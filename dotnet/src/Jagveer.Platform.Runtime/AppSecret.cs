using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Jagveer.Platform.Runtime;

public sealed class AppSecretOptions
{
    public const string SectionName = "App";

    public string SigningSecret { get; init; } = "";

    /// <summary>Secrets from before. They only open and check what was made with them.</summary>
    public string[] PreviousSigningSecrets { get; init; } = [];
}

internal sealed class AppSecretOptionsValidator : IValidateOptions<AppSecretOptions>
{
    private const int MinBytes = 32;

    public ValidateOptionsResult Validate(string? name, AppSecretOptions options)
    {
        if (Encoding.UTF8.GetByteCount(options.SigningSecret) < MinBytes)
            return ValidateOptionsResult.Fail($"App:SigningSecret must be a random text of {MinBytes} characters or more.");
        // An empty one is a setting that a chart or compose file passes on without a value.
        return options.PreviousSigningSecrets.Any(secret => secret.Length > 0 && Encoding.UTF8.GetByteCount(secret) < MinBytes)
            ? ValidateOptionsResult.Fail($"Each of App:PreviousSigningSecrets must have {MinBytes} characters or more.")
            : ValidateOptionsResult.Success;
    }
}

public static class AppSecretSetup
{
    /// <summary>
    /// Adds <see cref="AppSecret"/>, also as the <see cref="IDataProtectionProvider"/> of the whole app. No keys are stored:
    /// they all come from <c>App:SigningSecret</c>, which every replica has after a restart too.
    /// </summary>
    public static IServiceCollection AddAppSecret(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<AppSecretOptions>().Bind(configuration.GetSection(AppSecretOptions.SectionName)).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<AppSecretOptions>, AppSecretOptionsValidator>());
        services.TryAddSingleton<AppSecret>();
        // AddAuthentication brings one that keeps its keys in a file of the container.
        return services.Replace(ServiceDescriptor.Singleton<IDataProtectionProvider>(provider => provider.GetRequiredService<AppSecret>()));
    }
}

/// <summary>
/// The app's one secret, as a key for each purpose: what is signed or encrypted for one can't be used for another.
/// <see cref="Sign"/> is for addresses that work without signing in, and gives the same signature each time. A protector
/// encrypts what only the app may read again, such as tokens of other services.
/// </summary>
public sealed class AppSecret : IDataProtectionProvider
{
    private readonly byte[][] _secrets;
    private readonly Protector _protector;

    public AppSecret(IOptions<AppSecretOptions> options)
    {
        _secrets = [.. options.Value.PreviousSigningSecrets.Where(secret => secret.Length > 0).Prepend(options.Value.SigningSecret).Select(Encoding.UTF8.GetBytes)];
        _protector = new Protector(Keys("encrypt"));
    }

    /// <summary>For an address, in base64url. Put everything that must not change into the message.</summary>
    public string Sign(string purpose, string message) => Base64Url.EncodeToString(Sign(Keys("sign:" + purpose)[0], message));

    public bool Verify(string purpose, string message, string? signature) =>
        signature?.Length == Base64Url.GetEncodedLength(HMACSHA256.HashSizeInBytes) && Base64Url.IsValid(signature) &&
        Keys("sign:" + purpose).Any(key => CryptographicOperations.FixedTimeEquals(Sign(key, message), Base64Url.DecodeFromChars(signature)));

    public IDataProtector CreateProtector(string purpose) => _protector.CreateProtector(purpose);

    /// <summary>A pair of keys on the curve P-256, the same each time, for a service that knows the app by the public one.</summary>
    internal ECDsa KeyPair(string purpose)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                return ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, D = Keys($"pair:{purpose}:{attempt}")[0] });
            }
            catch (CryptographicException) when (attempt < 5)
            {
                // One in four billion numbers is no key of this curve.
            }
        }
    }

    private byte[][] Keys(string purpose) =>
        [.. _secrets.Select(secret => HKDF.DeriveKey(HashAlgorithmName.SHA256, secret, 32, info: Encoding.UTF8.GetBytes(purpose)))];

    private static byte[] Sign(byte[] key, string message) => HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(message));

    /// <summary>
    /// AES-256-GCM. Each message has a random salt, and a key and nonce made from it, so no key is ever used twice:
    /// <c>1 | salt | tag | encrypted</c>.
    /// </summary>
    /// <param name="keys">The current one, and those from before.</param>
    private sealed class Protector(byte[][] keys) : IDataProtector
    {
        private const byte Version = 1;
        private const int Salt = 16;
        private const int Tag = 16;
        private const int Head = 1 + Salt + Tag;

        public IDataProtector CreateProtector(string purpose) => new Protector([.. keys.Select(key => Sign(key, purpose))]);

        public byte[] Protect(byte[] plaintext)
        {
            var sealedData = new byte[Head + plaintext.Length];
            sealedData[0] = Version;
            RandomNumberGenerator.Fill(sealedData.AsSpan(1, Salt));
            using var cipher = Cipher(keys[0], sealedData, out var nonce);
            cipher.Encrypt(nonce, plaintext, sealedData.AsSpan(Head), sealedData.AsSpan(1 + Salt, Tag));
            return sealedData;
        }

        public byte[] Unprotect(byte[] protectedData)
        {
            if (protectedData.Length >= Head && protectedData[0] == Version)
            {
                var plaintext = new byte[protectedData.Length - Head];
                foreach (var key in keys)
                {
                    using var cipher = Cipher(key, protectedData, out var nonce);
                    try
                    {
                        cipher.Decrypt(nonce, protectedData.AsSpan(Head), protectedData.AsSpan(1 + Salt, Tag), plaintext);
                        return plaintext;
                    }
                    catch (AuthenticationTagMismatchException)
                    {
                        // Perhaps made with an earlier secret.
                    }
                }
            }
            throw new CryptographicException("This wasn't encrypted with App:SigningSecret for this purpose, or it was changed.");
        }

        private static AesGcm Cipher(byte[] key, byte[] sealedData, out byte[] nonce)
        {
            var made = HKDF.DeriveKey(HashAlgorithmName.SHA256, key, 32 + 12, salt: sealedData[1..(1 + Salt)]);
            nonce = made[32..];
            return new AesGcm(made.AsSpan(0, 32), Tag);
        }
    }
}
