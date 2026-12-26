import { Component, inject, input, signal } from '@angular/core';
import { ActivatedRoute, type Routes } from '@angular/router';
import {
  AuthCallbackPage,
  AuthService,
  OIDC_CALLBACK_PATH,
  SIGN_IN_PATH,
  noAuthGuard,
  signInReturnUrl,
} from '@jagveerllc/platform/auth';
import { AppLogo, PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { InstanceFooter } from './instance-footer';

/** `/signin`: where visitors land when a page needs a person. Accounts asks for the password, not this page. */
@Component({
  selector: 'app-sign-in-page',
  imports: [AppLogo, InstanceFooter],
  template: `
    <div
      class="flex min-h-screen flex-col items-center justify-center bg-[radial-gradient(ellipse_60%_45%_at_50%_0%,var(--color-accent-soft),transparent)] px-4 py-16"
    >
      <main id="main-content" tabindex="-1" class="w-full max-w-sm">
        <div class="card p-8 text-center">
          <app-logo class="mx-auto size-11" />
          <h1 class="mt-5 font-display text-xl font-semibold text-fg" i18n>
            Sign in to {{ config.app.name }}
          </h1>
          @if (config.customization.branding.tagline ?? tagline(); as text) {
            <p class="mt-2 text-sm text-fg-2">{{ text }}</p>
          }
          <button
            type="button"
            (click)="signIn()"
            [disabled]="redirecting()"
            class="btn btn-primary btn-lg mt-8 w-full"
            data-testid="sign-in"
          >
            @if (redirecting()) {
              <span class="spinner spinner-sm" aria-hidden="true"></span>
              <ng-container i18n>Redirecting…</ng-container>
            } @else {
              <ng-container i18n>Sign in</ng-container>
            }
          </button>
        </div>
      </main>
      <footer
        class="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-fg-3"
      >
        <app-instance-footer />
      </footer>
    </div>
  `,
})
export class SignInPage {
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  protected readonly config = inject(PLATFORM_CONFIG);
  /** What the app is for, when the instance has no tagline of its own. */
  readonly tagline = input<string>();
  protected readonly redirecting = signal(false);

  protected async signIn(): Promise<void> {
    if (this.redirecting()) return;
    this.redirecting.set(true);
    try {
      const { queryParamMap, fragment } = this.route.snapshot;
      await this.auth.login(signInReturnUrl(queryParamMap.get('returnUrl'), fragment));
    } finally {
      this.redirecting.set(false);
    }
  }
}

/** The sign-in page and the page that sign-in returns to: `...signInRoutes('Play and publish browser games.')`. */
export function signInRoutes(tagline: string): Routes {
  return [
    {
      path: SIGN_IN_PATH.slice(1),
      title: $localize`Sign in`,
      canActivate: [noAuthGuard],
      component: SignInPage,
      data: { tagline },
    },
    {
      path: OIDC_CALLBACK_PATH.slice(1),
      title: $localize`Signing in`,
      component: AuthCallbackPage,
    },
  ];
}
