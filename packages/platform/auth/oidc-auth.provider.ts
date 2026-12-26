import {
  DestroyRef,
  DOCUMENT,
  Injectable,
  InjectionToken,
  computed,
  inject,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import type { User, UserManager } from 'oidc-client-ts';
import { PLATFORM_CONFIG, isMissingFile, loadNewVersion } from '@jagveerllc/platform/config';
import { ToastService } from '@jagveerllc/platform/ui';
import type { AuthProvider, AuthUser, LoginOptions, LogoutOptions } from './auth.types';
import { signInLink } from './sign-in-link';
import { safeReturnUrl, signInReturnUrl } from './return-url';

type OidcClientModule = typeof import('oidc-client-ts');

/** Loads `oidc-client-ts` when it is needed, outside the initial bundle. Tests replace it with a fake module. */
export const OIDC_CLIENT = new InjectionToken<() => Promise<OidcClientModule>>('OIDC_CLIENT', {
  providedIn: 'root',
  factory: () => () => import('oidc-client-ts'),
});

/** Redirect URI registered with the identity provider. */
export const OIDC_CALLBACK_PATH = '/auth/callback';

/** The library's own text ("No matching state found in storage") tells a person nothing. */
function callbackProblem(error: unknown): string {
  const text = error instanceof Error ? error.message : '';
  const code = (error as { error?: unknown } | null)?.error;
  if (code === 'access_denied') return $localize`Sign-in was cancelled.`;
  if (/state/i.test(text) || code === 'invalid_grant' || /expired/i.test(text))
    return $localize`This sign-in link has expired or was already used. Try again.`;
  if (error instanceof TypeError || (error as Error | null)?.name === 'ErrorTimeout')
    return $localize`The sign-in service is unreachable. Please try again later.`;
  return $localize`Sign-in could not be completed. Try again.`;
}

/** Name of the Web Lock that serialises token renewal across this app's tabs (Web Locks are per origin). */
export const RENEWAL_LOCK = 'oidc-renewal';

/** A stored token with less than this left is renewed rather than reused. */
const FRESH_SECONDS = 30;

/** Waits before retrying a renewal that failed for a transient reason (network, IdP down). */
export const RENEWAL_BACKOFF_MS = [500, 1000, 2000];

/** OAuth errors that mean the session is over: only these sign the user out. */
const SESSION_ENDED = new Set(['invalid_grant', 'login_required']);

/** State round-tripped through the IdP during redirect sign-in. */
interface SignInState {
  returnUrl: string;
}

/** What the access token and `user` say about the person. Accounts puts their workspaces into the token itself. */
const SCOPES = 'openid profile email';

/**
 * Sign-in with Accounts' OpenID Connect provider through `oidc-client-ts`:
 * authorization code + PKCE with a full-page redirect. Access tokens are
 * renewed with refresh tokens shortly before they expire.
 *
 * Renewal works with identity providers that rotate refresh tokens (each one
 * single use) and without `offline_access`:
 * - Tabs share the stored session, and only one tab renews at a time (a Web
 *   Lock; browsers without the Web Locks API skip it and rely on the recovery
 *   below). A tab that waited for the lock reuses the token the other tab got.
 * - A failed renewal (for example `invalid_grant`, when another tab already
 *   used the refresh token, or a revoked session) is retried once. If that
 *   fails too, the local session is cleared and the user is sent to the
 *   sign-in page with the current URL as `returnUrl`. It never loops.
 * - A session without a refresh token lasts as long as its access token, then
 *   the user signs in again. The library's fallback, a hidden iframe, is never
 *   used: the apps' Content-Security-Policy blocks it, so it only times out.
 * - Signing out in one tab signs the others out, and so does signing in as
 *   someone else: a tab never keeps showing one account's data to another.
 */
@Injectable({ providedIn: 'root' })
export class OidcAuthProvider implements AuthProvider {
  private readonly config = inject(PLATFORM_CONFIG).signIn;
  private readonly loadClient = inject(OIDC_CLIENT);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);

  // oidc-client-ts already keys stored sessions by issuer and client. Keep its default
  // user-store prefix for compatibility, and scope our own state and locks the same way.
  private readonly scope = JSON.stringify([this.config.authority, this.config.clientId]);
  private readonly statePrefix = 'oidc.state.' + this.scope + '.';
  private readonly pendingKey = 'oidc.return.' + this.scope;

  pendingSignInDestination(): string {
    try {
      return signInReturnUrl(this.document.defaultView?.sessionStorage.getItem(this.pendingKey));
    } catch {
      return '/';
    }
  }

  private rememberDestination(path: string | null): void {
    try {
      const storage = this.document.defaultView?.sessionStorage;
      if (path === null) storage?.removeItem(this.pendingKey);
      else storage?.setItem(this.pendingKey, path);
    } catch {
      // The normal callback still has the return path in the OIDC state.
    }
  }

  private readonly oidcUser = signal<User | null>(null);

  readonly user = computed(() => toAuthUser(this.oidcUser()));
  readonly loading = signal(true);
  readonly isAuthenticated = computed(() => this.oidcUser() !== null);

  private manager: UserManager | null = null;
  private redirecting = false;
  private initialized?: Promise<void>;
  private renewal: Promise<User | null> | null = null;
  /** Whose session ended while the page was open. */
  private signedOut: string | null = null;

  init(): Promise<void> {
    return (this.initialized ??= this.initialize());
  }

  async login(returnUrl: string, options: LoginOptions = {}): Promise<void> {
    const manager = await this.requireManager();
    if (this.redirecting) return;
    this.redirecting = true;
    try {
      const state: SignInState = { returnUrl: signInReturnUrl(returnUrl) };
      this.rememberDestination(state.returnUrl);
      await manager.signinRedirect(
        options.reauthenticate ? { state, prompt: 'login', max_age: 0 } : { state }
      );
    } finally {
      this.redirecting = false;
    }
  }

  /**
   * Completes a redirect sign-in on {@link OIDC_CALLBACK_PATH} and returns the
   * in-app URL the user started from. A failure's message says what the person can do; its `cause` has the detail.
   */
  async completeSignIn(url: string = this.document.location.href): Promise<string> {
    const manager = await this.requireManager();
    const callback = new URL(url);
    if (
      callback.origin !== this.document.location.origin ||
      callback.pathname !== OIDC_CALLBACK_PATH ||
      callback.username ||
      callback.password
    ) {
      throw new Error('Unexpected sign-in callback location.');
    }
    const user = await manager.signinRedirectCallback(url).catch((error: unknown) => {
      throw new Error(callbackProblem(error), { cause: error });
    });
    this.oidcUser.set(user);
    this.rememberDestination(null);
    return signInReturnUrl((user.state as SignInState | undefined)?.returnUrl);
  }

  /** Signs out at the IdP when it has an end-session endpoint (unless told not to), otherwise locally. */
  async logout(options: LogoutOptions = {}): Promise<void> {
    this.rememberDestination(null);
    await this.init();
    const manager = this.manager;
    const endSession =
      manager && options.endSession !== false
        ? await manager.metadataService.getEndSessionEndpoint().catch(() => undefined)
        : undefined;

    if (manager && endSession) {
      // Removes the stored user, then leaves the app for the IdP.
      await manager.signoutRedirect();
      return;
    }

    await manager?.removeUser();
    this.oidcUser.set(null);
    if (options.returnUrl) {
      await this.router.navigate(['/signin'], signInLink(options.returnUrl));
    } else {
      await this.router.navigateByUrl(safeReturnUrl(options.redirectTo));
    }
  }

  async getAccessToken(): Promise<string | null> {
    await this.init();
    let user = this.oidcUser();
    if (user?.expired) {
      user = await this.renew();
    }
    return user && user.access_token;
  }

  async refreshToken(): Promise<boolean> {
    await this.init();
    return (await this.renew()) !== null;
  }

  async tokenReplaced(token: string): Promise<boolean> {
    const current = this.oidcUser();
    if (!this.manager || !current) return false;
    if (current.access_token !== token) return true;
    const stored = await this.manager.getUser().catch(() => null);
    if (
      !stored ||
      stored.profile.sub !== current.profile.sub ||
      stored.access_token === token ||
      !isFresh(stored)
    )
      return false;
    this.oidcUser.set(stored);
    return true;
  }

  private async initialize(): Promise<void> {
    try {
      const { UserManager, WebStorageStateStore } = await this.loadClient();
      const location = this.document.location;
      const win = this.document.defaultView;
      if (!win) throw new Error('OIDC sign-in requires a browser.');
      const manager = new UserManager({
        authority: this.config.authority,
        client_id: this.config.clientId,
        redirect_uri: `${location.origin}${OIDC_CALLBACK_PATH}`,
        post_logout_redirect_uri: `${location.origin}/`,
        response_type: 'code',
        scope: SCOPES,
        // Renewal is ours (renew()), so it can be serialised across tabs and recovered.
        automaticSilentRenew: false,
        // Keep the session across tabs and restarts.
        userStore: new WebStorageStateStore({ store: win.localStorage }),
        stateStore: new WebStorageStateStore({
          prefix: this.statePrefix,
          store: win.localStorage,
        }),
      });

      manager.events.addUserLoaded((user) => this.oidcUser.set(user));
      manager.events.addUserUnloaded(() => this.oidcUser.set(null));
      // About a minute before the access token expires.
      manager.events.addAccessTokenExpiring(() => void this.renew());
      const onStorage = (event: StorageEvent) => void this.followOtherTabs(manager, event);
      win.addEventListener('storage', onStorage);
      this.destroyRef.onDestroy(() => win.removeEventListener('storage', onStorage));
      this.manager = manager;

      const stored = await manager.getUser();
      this.oidcUser.set(stored);
      if (stored?.expired) {
        await this.renew();
      }
      void manager.clearStaleState().catch(() => undefined);
    } catch (err) {
      // The file of the sign-in library went with an older version. The page opens anew, and until then nobody is told that
      // they are signed out.
      if (isMissingFile(err) && loadNewVersion(this.document.location.href))
        return new Promise(() => undefined);
      console.error('[Auth] OIDC initialisation failed', err);
      this.oidcUser.set(null);
      // Offline, perhaps. Whoever asks next tries again.
      if (!this.manager) this.initialized = undefined;
    }
    this.loading.set(false);
  }

  /**
   * Another tab renewed the shared session, ended it, or signed in as someone else. Or they signed in again there, while this
   * page kept what they had not saved.
   */
  private async followOtherTabs(manager: UserManager, event: StorageEvent): Promise<void> {
    // The library's key for the stored user. A null key means the whole storage was cleared.
    const key = `oidc.user:${this.config.authority}:${this.config.clientId}`;
    if (event.key !== null && event.key !== key) return;
    const current = this.oidcUser();
    const person = current?.profile.sub ?? this.signedOut;
    if (!person) return;
    const stored = await manager.getUser().catch(() => null);
    if (current !== this.oidcUser()) return;
    if (stored?.profile.sub === person) this.oidcUser.set(stored);
    else if (current) await this.endSession(person);
  }

  /** Single-flight renewal in this tab, serialised across tabs. */
  private renew(): Promise<User | null> {
    const manager = this.manager;
    const current = this.oidcUser();
    if (!manager || !current) {
      return Promise.resolve(null);
    }
    return (this.renewal ??= withRenewalLock(this.document, this.scope, () =>
      this.renewOnce(manager, current)
    ).finally(() => (this.renewal = null)));
  }

  private async renewOnce(manager: UserManager, current: User): Promise<User | null> {
    let refusals = 0;
    let transientFailures = 0;
    for (;;) {
      // Another tab may have renewed while this one waited (or just failed): the store is shared.
      const stored = await manager.getUser().catch(() => null);
      if (stored?.profile.sub !== current.profile.sub) {
        // Signed out, or signed in as someone else, in another tab.
        await this.endSession(current.profile.sub);
        return null;
      }
      if (isFresh(stored) && stored.access_token !== current.access_token) {
        this.oidcUser.set(stored);
        return stored;
      }
      if (!stored.refresh_token) {
        // Nothing to renew with: the session lasts until its access token expires.
        if (!stored.expired) return null;
        break;
      }
      try {
        const user = await manager.signinSilent();
        this.oidcUser.set(user);
        return user;
      } catch (err) {
        if (sessionEnded(err)) {
          console.warn(
            `[Auth] The identity provider refused to renew the session (${refusals + 1} of 2)`,
            err
          );
          if (++refusals < 2) continue;
          break;
        }
        if (transientFailures >= RENEWAL_BACKOFF_MS.length) {
          console.warn(
            '[Auth] Session renewal keeps failing; keeping the session and trying again later',
            err
          );
          return null;
        }
        await delay(RENEWAL_BACKOFF_MS[transientFailures++]);
      }
    }

    // The refresh token is spent or missing, or the session was revoked.
    await manager.removeUser().catch(() => undefined);
    await this.endSession(current.profile.sub);
    return null;
  }

  /** Signs this tab out and asks for sign-in, then comes back here. A page with unsaved work asks before it goes. */
  private async endSession(person: string): Promise<void> {
    const returnUrl = this.router.url;
    this.signedOut = person;
    this.oidcUser.set(null);
    if (!this.loading()) {
      this.toast.error($localize`You are signed out. Please sign in again.`);
    }
    // At start-up the guards send the signed-out user to sign in, with the URL they asked for. Navigating from here
    // would wait for those guards, and they wait for start-up: the page would stay blank.
    if (
      !this.loading() &&
      !returnUrl.startsWith('/signin') &&
      !returnUrl.startsWith(OIDC_CALLBACK_PATH)
    ) {
      await this.router.navigate(['/signin'], signInLink(returnUrl));
    }
  }

  private async requireManager(): Promise<UserManager> {
    await this.init();
    if (!this.manager) {
      throw new Error('Sign-in is unavailable: the identity provider could not be initialised.');
    }
    return this.manager;
  }
}

function toAuthUser(user: User | null): AuthUser | null {
  if (!user) {
    return null;
  }
  const profile = user.profile;
  return {
    sub: profile.sub,
    name: profile.name ?? profile.preferred_username ?? null,
    email: profile.email ?? null,
    picture: profile.picture ?? null,
  };
}

/** `invalid_grant` or `login_required` from the identity provider (an oidc-client-ts `ErrorResponse`). */
function sessionEnded(err: unknown): boolean {
  const code = (err as { error?: unknown } | null)?.error;
  return typeof code === 'string' && SESSION_ENDED.has(code);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFresh(user: User): boolean {
  return !user.expired && (user.expires_in ?? Number.POSITIVE_INFINITY) > FRESH_SECONDS;
}

/**
 * Runs `renew` holding a cross-tab Web Lock, so tabs never spend the same
 * (single-use) refresh token. Without the Web Locks API it runs unlocked.
 */
function withRenewalLock<T>(
  document: Document,
  scope: string,
  renew: () => Promise<T>
): Promise<T> {
  const locks = document.defaultView?.navigator?.locks;
  return locks ? (locks.request(RENEWAL_LOCK + scope, renew) as Promise<T>) : renew();
}
