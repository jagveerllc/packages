import { Component, type OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { signInLink } from './sign-in-link';
import { OidcAuthProvider } from './oidc-auth.provider';

/** `/auth/callback`: finishes signing in, then goes to the page the person started from. */
@Component({
  selector: 'app-auth-callback-page',
  imports: [RouterLink],
  template: `
    <main
      id="main-content"
      tabindex="-1"
      class="flex min-h-screen items-center justify-center px-4"
    >
      @if (error(); as message) {
        <div class="card w-full max-w-md p-8 text-center" role="alert">
          <h1 class="font-display text-xl font-semibold text-fg" i18n>Sign-in failed</h1>
          <p class="mt-2 mb-6 text-sm break-words text-fg-2">{{ message }}</p>
          <div class="flex items-center justify-center gap-3">
            <a
              routerLink="/signin"
              [queryParams]="link.queryParams"
              [fragment]="link.fragment"
              class="btn btn-secondary"
              i18n
              >Back to sign-in</a
            >
            <button
              type="button"
              [disabled]="redirecting()"
              (click)="retry()"
              class="btn btn-primary"
            >
              @if (redirecting()) {
                <span class="spinner spinner-sm" aria-hidden="true"></span>
              }
              <ng-container i18n>Try again</ng-container>
            </button>
          </div>
        </div>
      } @else {
        <div class="flex flex-col items-center gap-4" role="status">
          <div class="spinner text-accent-fg" aria-hidden="true"></div>
          <p class="text-sm text-fg-2" i18n>Signing you in…</p>
        </div>
      }
    </main>
  `,
})
export class AuthCallbackPage implements OnInit {
  private readonly oidc = inject(OidcAuthProvider);
  private readonly router = inject(Router);
  protected readonly destination = this.oidc.pendingSignInDestination();
  protected readonly link = signInLink(this.destination);
  protected readonly error = signal<string | null>(null);
  protected readonly redirecting = signal(false);

  async ngOnInit(): Promise<void> {
    try {
      const returnUrl = await this.oidc.completeSignIn();
      await this.router.navigateByUrl(returnUrl, { replaceUrl: true });
    } catch (error) {
      console.error('[Auth] Could not complete sign-in', error);
      this.error.set(
        error instanceof Error && error.message
          ? error.message
          : $localize`Sign-in could not be completed.`
      );
    }
  }

  protected async retry(): Promise<void> {
    if (this.redirecting()) return;
    this.redirecting.set(true);
    try {
      await this.oidc.login(this.destination);
    } catch (error) {
      console.error('[Auth] Could not start sign-in', error);
      this.redirecting.set(false);
      this.error.set($localize`The sign-in service is unreachable. Please try again later.`);
    }
  }
}
