using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace Jagveer.Platform.Runtime.Tests;

public sealed class AppSecretTests
{
    private const string Fixture = "a fixture that nobody has to guess";
    private const string Later = "the next fixture, just as long as that";

    private static AppSecret Create(string secret = Fixture, params string[] previous) =>
        new(Options.Create(new AppSecretOptions { SigningSecret = secret, PreviousSigningSecrets = previous }));

    [Fact]
    public void AnotherReplicaReadsWhatOneEncrypted()
    {
        var protector = Create().CreateProtector("tokens", "account-1");
        var first = protector.Protect("xoxb-secret");
        Assert.NotEqual(first, protector.Protect("xoxb-secret"));
        Assert.Equal("xoxb-secret", Create().CreateProtector("tokens").CreateProtector("account-1").Unprotect(first));
        Assert.Equal("", protector.Unprotect(protector.Protect("")));
    }

    /// <summary>Made by another program from the description of the format. Stored values must stay readable.</summary>
    [Fact]
    public void TheFormatsStayTheSame()
    {
        Assert.Equal("xoxb-secret", Create().CreateProtector("tokens", "account-1")
            .Unprotect("AQABAgMEBQYHCAkKCwwNDg--1gKVeP44jtvE765Vw90p1UZsCALnjIMs-8E"));
        Assert.Equal("GmB67MtqGo9wISiz47pTFMi3Tjy3y5vpdhnAWJ-K4Us", Create().Sign("files", "photo.png?until=1"));
    }

    [Fact]
    public void NothingElseOpensIt()
    {
        var protector = Create().CreateProtector("tokens", "account-1");
        var sealedData = protector.Protect(Encoding.UTF8.GetBytes("xoxb-secret"));
        void Refuses(IDataProtector other, byte[] data) => Assert.ThrowsAny<CryptographicException>(() => other.Unprotect(data));

        Refuses(Create().CreateProtector("tokens", "account-2"), sealedData);
        Refuses(Create().CreateProtector("tokens"), sealedData);
        Refuses(Create().CreateProtector("tokensaccount-1"), sealedData);
        Refuses(Create(Later).CreateProtector("tokens", "account-1"), sealedData);
        for (var i = 0; i < sealedData.Length; i++)
        {
            var changed = sealedData.ToArray();
            changed[i] ^= 1;
            Refuses(protector, changed);
            Refuses(protector, sealedData[..i]);
        }
    }

    [Fact]
    public void AnEarlierSecretOnlyReads()
    {
        var before = Create();
        var after = Create(Later, "", Fixture);
        var old = before.CreateProtector("tokens").Protect("xoxb-secret");
        Assert.Equal("xoxb-secret", after.CreateProtector("tokens").Unprotect(old));
        Assert.True(after.Verify("files", "photo.png", before.Sign("files", "photo.png")));

        var made = after.CreateProtector("tokens").Protect("xoxb-secret");
        Assert.ThrowsAny<CryptographicException>(() => before.CreateProtector("tokens").Unprotect(made));
        Assert.False(before.Verify("files", "photo.png", after.Sign("files", "photo.png")));
    }

    [Fact]
    public void ASignatureIsForOneMessageAndPurpose()
    {
        var signature = Create().Sign("files", "photo.png?until=1");
        Assert.True(Create().Verify("files", "photo.png?until=1", signature));
        Assert.False(Create().Verify("files", "photo.png?until=2", signature));
        Assert.False(Create().Verify("archives", "photo.png?until=1", signature));
        Assert.False(Create(Later).Verify("files", "photo.png?until=1", signature));
        foreach (var wrong in new[] { null, "", signature[1..], signature + "A", signature[..^1] + "!", signature[..^1] + "é", new string(' ', 43), new string('A', 43) })
            Assert.False(Create().Verify("files", "photo.png?until=1", wrong));
    }

    [Theory]
    [InlineData("App:SigningSecret", "")]
    [InlineData("App:SigningSecret", "31 characters aren't enough....")]
    [InlineData("App:PreviousSigningSecrets:0", "short")]
    public async Task AShortSecretStopsTheStart(string key, string value)
    {
        var refusal = await Assert.ThrowsAsync<OptionsValidationException>(() => TestApp.StartAsync(settings: new() { [key] = value }));
        Assert.DoesNotContain(value is "" ? Fixture : value, refusal.Message);
    }

    [Fact]
    public async Task EverythingInTheAppUsesIt()
    {
        await using var app = await TestApp.StartAsync();
        Assert.Same(app.Services.GetRequiredService<AppSecret>(), app.Services.GetRequiredService<IDataProtectionProvider>());
    }
}
