using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.SignIn;

/// <summary>How every scheme of an app reads its token and says that one is needed.</summary>
public static class BearerChallenge
{
    /// <summary>The token in <c>Authorization</c>, or null.</summary>
    public static string? TokenOf(HttpRequest request)
    {
        const string bearer = "Bearer ";
        var header = request.Headers.Authorization.ToString();
        return header.StartsWith(bearer, StringComparison.OrdinalIgnoreCase) && header[bearer.Length..].Trim() is { Length: > 0 } token
            ? token
            : null;
    }

    /// <summary>
    /// Answers 401. Call it in <c>HandleChallengeAsync</c> of a scheme of the app's own. An assistant learns where to connect.
    /// </summary>
    public static void Write(HttpContext context)
    {
        var parameters = new List<string>();
        if (TokenOf(context.Request) is not null) parameters.Add("error=\"invalid_token\"");
        if (context.GetEndpoint()?.Metadata.GetMetadata<AgentAccess>() is { Connections: true } &&
            context.RequestServices.GetService<ConnectionSettings>() is { Enabled: true } connections)
            parameters.Add($"resource_metadata=\"{connections.MetadataUrl}\"");
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        context.Response.Headers.WWWAuthenticate = parameters.Count == 0 ? "Bearer" : "Bearer " + string.Join(", ", parameters);
    }
}
