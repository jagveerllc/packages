using Google.Apis.Auth.OAuth2;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>Tokens for Google Cloud's APIs, as the app's own Google identity. A test replaces it.</summary>
public interface IGoogleAccess
{
    Task<string> GetTokenAsync(CancellationToken ct);
}

/// <summary>
/// Workload Identity on GKE, or <c>gcloud auth application-default login</c> on a developer's machine. A failed start isn't
/// remembered: right after a pod starts the metadata server may not answer yet.
/// </summary>
internal sealed class GoogleAccess : IGoogleAccess
{
    private GoogleCredential? _credential;

    public async Task<string> GetTokenAsync(CancellationToken ct)
    {
        // Two at once make it twice, which does no harm. It renews its own tokens.
        _credential ??= (await GoogleCredential.GetApplicationDefaultAsync(ct)).CreateScoped("https://www.googleapis.com/auth/cloud-platform");
        return await _credential.UnderlyingCredential.GetAccessTokenForRequestAsync(cancellationToken: ct);
    }
}
