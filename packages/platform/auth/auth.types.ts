import { Signal } from '@angular/core';

/** The signed-in person, as the access token's sign-in describes them. */
export interface AuthUser {
  /** Their id in Accounts. */
  sub: string;
  name: string | null;
  email: string | null;
  picture: string | null;
}

/** How {@link AuthService} signs people in: {@link OidcAuthProvider}, or a stub in tests. */
export interface AuthProvider {
  /** The signed-in user, or null. */
  readonly user: Signal<AuthUser | null>;
  /** True until the provider knows whether a session exists. */
  readonly loading: Signal<boolean>;
  /** True when API calls are made on behalf of a signed-in user. */
  readonly isAuthenticated: Signal<boolean>;

  /** Restores any existing session. Idempotent; every other method awaits it. */
  init(): Promise<void>;
  /** Starts sign-in and returns the user to `returnUrl` (an in-app path) afterwards. */
  login(returnUrl: string, options?: LoginOptions): Promise<void>;
  /**
   * Signs out. With `endSession: false` only the local session is cleared and the
   * user stays in the app (used when the API rejects a token, so a misconfigured
   * server can't bounce the user through the IdP in a loop).
   */
  logout(options?: LogoutOptions): Promise<void>;
  /** Bearer token for API calls, or null when there isn't one. Never rejects. */
  getAccessToken(): Promise<string | null>;
  /**
   * Gets a fresh token from the identity provider without user interaction
   * (`signinSilent`), for claims that changed since sign-in (a new account's
   * workspaces). Resolves to whether a new token was obtained. Never rejects.
   */
  refreshToken(): Promise<boolean>;
  /**
   * Whether `token` is no longer this session's token, because this tab or another one renewed it. The API's 401
   * for such a token says nothing about the session.
   */
  tokenReplaced(token: string): Promise<boolean>;
}

export interface LoginOptions {
  /** Make the person enter their credentials again, even with a session at the identity provider. */
  reauthenticate?: boolean;
}

export interface LogoutOptions {
  /** Also end the session at the identity provider when it supports that. Default true. */
  endSession?: boolean;
  /**
   * With `endSession: false`: go to the sign-in page and come back to this
   * in-app URL afterwards, instead of going home.
   */
  returnUrl?: string;
  /** Where a local sign-out without `returnUrl` goes: an in-app URL. Default `/`. */
  redirectTo?: string;
}
