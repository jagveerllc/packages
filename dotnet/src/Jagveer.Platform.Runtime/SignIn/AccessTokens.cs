using System.Globalization;
using System.Text.Json;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Workspaces;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>The <c>workspaces</c> claim of this request's token. Null: the token doesn't have one.</summary>
internal sealed record WorkspacesInToken(string? Json, DateTimeOffset IssuedAt);

/// <summary>What the app takes as proof that a person is signed in: an access token that Accounts' sign-in made for it.</summary>
internal sealed class AccessTokens(
    IOptions<AccountsOptions> accounts, AppInstance app, IConfigurationManager<OpenIdConnectConfiguration> issuer)
    : IConfigureNamedOptions<JwtBearerOptions>
{
    private static readonly string[] Types = ["Bearer", "at+jwt", "application/at+jwt"];

    public void Configure(JwtBearerOptions options) => Configure(JwtBearerDefaults.AuthenticationScheme, options);

    public void Configure(string? name, JwtBearerOptions options)
    {
        if (name != JwtBearerDefaults.AuthenticationScheme) return;
        var url = accounts.Value.Issuer.TrimEnd('/');
        options.ConfigurationManager = issuer;
        options.Audience = app.Id;
        options.MapInboundClaims = false;
        options.IncludeErrorDetails = false;
        options.SaveToken = false;
        options.TokenValidationParameters.ValidIssuers = [url, url + "/"];
        options.TokenValidationParameters.ClockSkew = TimeSpan.FromSeconds(30);
        options.TokenValidationParameters.NameClaimType = "name";
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = ReachIssuerAsync,
            OnTokenValidated = context =>
            {
                var token = (JsonWebToken)context.SecurityToken;
                if (Refuse(token) is { } reason) context.Fail(reason);
                else context.HttpContext.Features.Set(ReadWorkspaces(token));
                return Task.CompletedTask;
            },
            OnChallenge = context =>
            {
                context.HandleResponse();
                BearerChallenge.Write(context.HttpContext);
                return Task.CompletedTask;
            }
        };
    }

    /// <summary>Without the issuer's keys a good token looks like a bad one, and the browser would sign the person out.</summary>
    private async Task ReachIssuerAsync(MessageReceivedContext context)
    {
        if (BearerChallenge.TokenOf(context.Request) is null) return;
        try
        {
            await issuer.GetConfigurationAsync(context.HttpContext.RequestAborted);
        }
        catch (Exception ex) when (!context.HttpContext.RequestAborted.IsCancellationRequested)
        {
            throw new AccountsUnavailableException(ex);
        }
    }

    /// <summary>
    /// The same issuer signs ID tokens, which end up in addresses and logs when people sign out, and tokens for other
    /// clients. Neither opens the app. An access token says what it is, in its content or in its header
    /// (<see href="https://www.rfc-editor.org/rfc/rfc9068">RFC 9068</see>): one that says nothing could be any of them.
    /// </summary>
    private string? Refuse(JsonWebToken token)
    {
        var says = token.TryGetPayloadValue<string>("typ", out var type) ? type : token.Typ;
        if (!Types.Contains(says, StringComparer.OrdinalIgnoreCase)) return "This isn't an access token.";
        if (token.TryGetClaim("at_hash", out _) || token.TryGetClaim("c_hash", out _)) return "This is an ID token.";
        return token.TryGetPayloadValue<string>("azp", out var client) && client == app.Id
            ? null
            : "The token was made for another client.";
    }

    private static WorkspacesInToken ReadWorkspaces(JsonWebToken token)
    {
        // The claims list turns an empty array into no claim at all, so the payload is read.
        var json = token.TryGetPayloadValue<JsonElement>(WorkspaceClaims.ClaimType, out var claim) && claim.ValueKind != JsonValueKind.Null
            ? claim.GetRawText()
            : null;
        return new(json, new DateTimeOffset(DateTime.SpecifyKind(token.IssuedAt, DateTimeKind.Utc)));
    }
}
