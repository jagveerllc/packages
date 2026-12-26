import type { LoginOptions, LogoutOptions } from './auth.types';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ToastService, UnsavedChanges } from '@jagveerllc/platform/ui';
import { AUTH_PROVIDER } from './auth-provider';
import { DeviceDrafts } from './device-drafts';

/** How long signing out waits for what comes before it. */
const BEFORE_SIGN_OUT_MS = 3_000;

/** Who is signed in, and signing in and out. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly provider = inject(AUTH_PROVIDER);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly drafts = inject(DeviceDrafts);
  private readonly unsaved = inject(UnsavedChanges);
  private readonly _signingOut = signal(false);
  private readonly before: (() => Promise<unknown>)[] = [];

  // ===========================================================================
  // STATE
  // ===========================================================================

  /** Current signed-in user. */
  readonly user = this.provider.user;

  /** True until the provider knows whether a session exists. */
  readonly loading = this.provider.loading;

  /** Whether API calls are made on behalf of a signed-in user. */
  readonly isAuthenticated = this.provider.isAuthenticated;

  /** User's display name or email. */
  readonly displayName = computed(() => {
    const u = this.user();
    return u?.name ?? u?.email ?? $localize`Anonymous`;
  });

  /** User's avatar URL. */
  readonly avatarUrl = computed(() => this.user()?.picture ?? null);

  /** User's email. */
  readonly email = computed(() => this.user()?.email ?? null);

  /** Identity provider subject (`sub` claim). */
  readonly userId = computed(() => this.user()?.sub ?? null);

  /** True while a sign-out is in progress. */
  readonly signingOut = this._signingOut.asReadonly();

  // ===========================================================================
  // ACTIONS
  // ===========================================================================

  /** Restores any existing session. Safe to call repeatedly; resolves once auth state is known. */
  init(): Promise<void> {
    return this.provider.init();
  }

  /**
   * Starts sign-in, returning to `returnUrl` (default: the current URL)
   * afterwards. Never rejects: if the identity provider can't be reached the
   * user is told so.
   */
  async login(returnUrl: string = this.router.url, ...options: [LoginOptions?]): Promise<void> {
    try {
      await this.provider.login(returnUrl, ...options);
    } catch (err) {
      console.error('[Auth] Could not start sign-in', err);
      this.toast.error($localize`Sign-in is unavailable right now. Please try again later.`);
    }
  }

  /**
   * Something to do first whenever the person signs out here, while requests are still in their name. Signing out goes on when
   * it fails or takes more than a few seconds.
   */
  beforeSignOut(task: () => Promise<unknown>): void {
    this.before.push(task);
  }

  /**
   * Signs out, and removes what the person had not saved from this device. Asks first when a page has unsaved work, and changes
   * nothing when they stay. Concurrent calls sign out once.
   */
  async logout(options?: LogoutOptions): Promise<void> {
    if (this._signingOut() || !(await this.unsaved.confirmLeave()) || this._signingOut()) return;
    this.unsaved.forget();
    this.drafts.clear();
    await this.end(options, this.before);
  }

  private async end(
    options?: LogoutOptions,
    before: readonly (() => Promise<unknown>)[] = []
  ): Promise<void> {
    if (this._signingOut()) return;
    this._signingOut.set(true);
    try {
      if (before.length)
        await Promise.race([
          Promise.allSettled(before.map((task) => task())),
          new Promise((resolve) => setTimeout(resolve, BEFORE_SIGN_OUT_MS)),
        ]);
      await this.provider.logout(options);
    } finally {
      this._signingOut.set(false);
    }
  }

  /**
   * The API answered 401 to a request sent with `token`. Tells the user and clears the local session, unless the
   * token was replaced meanwhile. Several failures at once are handled once. Drafts stay: the person comes back.
   */
  async sessionRejected(token: string | null, returnUrl: string = this.router.url): Promise<void> {
    if (this._signingOut() || (token && (await this.provider.tokenReplaced(token)))) return;
    // The question above took a moment: another failure may have signed out already.
    if (this._signingOut() || !this.isAuthenticated()) return;
    console.warn(
      '[Auth] The API rejected the session token (401). If this happens right after signing in, ' +
        "check that the server's Accounts:Issuer and Instance:Id match the token."
    );
    this.toast.error($localize`You are signed out. Please sign in again.`);
    await this.end({ endSession: false, returnUrl });
  }

  /** Bearer token for API calls, or null. */
  getAccessToken(): Promise<string | null> {
    return this.provider.getAccessToken();
  }

  /** A fresh token without user interaction (OIDC `signinSilent`). */
  refreshToken(): Promise<boolean> {
    return this.provider.refreshToken();
  }
}
