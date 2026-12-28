import { DOCUMENT, Injectable, inject } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';

/**
 * Counts what only the browser sees, such as a song that plays, for people who accepted analytics on the installation's
 * website. The app's own server gets the name of the action and decides whether it counts. No script of anyone else runs here.
 */
@Injectable({ providedIn: 'root' })
export class BrowserActions {
  private readonly document = inject(DOCUMENT);
  private readonly auth = inject(AuthService);
  // The server adds this link when it measures.
  private readonly on = inject(PLATFORM_CONFIG).customization.navigation.customLinks.some((link) =>
    link.url.endsWith('/?privacy=analytics')
  );

  /** @param action A name that the server passed to `MapBrowserActions`. Nothing waits for it or shows that it failed. */
  count(action: string): void {
    if (this.accepted()) void this.send(action).catch(() => undefined);
  }

  private accepted(): boolean {
    return (
      this.on &&
      this.auth.isAuthenticated() &&
      /(?:^|; )__Host-jv-consent=v1\.yes\./.test(this.document.cookie)
    );
  }

  private async send(action: string): Promise<void> {
    const token = await this.auth.getAccessToken();
    // They may have changed their mind while the token was renewed.
    if (!token || !this.accepted()) return;
    // Not HttpClient, which would show a failure, try again or end the session.
    await fetch(`/api/measurement/${action}`, {
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
  }
}
