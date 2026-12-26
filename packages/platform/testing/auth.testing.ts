/**
 * Test doubles for the auth layer. Not imported by application code.
 */
import { Provider, signal } from '@angular/core';
import type { User as OidcUser } from 'oidc-client-ts';
import { AUTH_PROVIDER, type AuthProvider, type AuthUser } from '@jagveerllc/platform/auth';

// =============================================================================
// Stub provider (for components, guards and interceptors)
// =============================================================================

/** An {@link AuthProvider} whose state tests set directly. */
export class StubAuthProvider implements AuthProvider {
  readonly user = signal<AuthUser | null>(null);
  readonly loading = signal(false);
  readonly isAuthenticated = signal(false);
  token: string | null = null;

  signIn(user: Partial<AuthUser> = {}): this {
    this.user.set({
      sub: 'user-1',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      picture: null,
      ...user,
    });
    this.isAuthenticated.set(true);
    return this;
  }

  init(): Promise<void> {
    return Promise.resolve();
  }

  login(_returnUrl: string): Promise<void> {
    return Promise.resolve();
  }

  logout(): Promise<void> {
    this.user.set(null);
    this.isAuthenticated.set(false);
    return Promise.resolve();
  }

  getAccessToken(): Promise<string | null> {
    return Promise.resolve(this.token);
  }

  refreshes = 0;

  refreshToken(): Promise<boolean> {
    this.refreshes++;
    return Promise.resolve(true);
  }

  tokenReplaced(_token: string): Promise<boolean> {
    return Promise.resolve(false);
  }
}

export function provideStubAuth(stub: StubAuthProvider): Provider {
  return { provide: AUTH_PROVIDER, useValue: stub };
}

// =============================================================================
// Fake oidc-client-ts
// =============================================================================

export interface FakeOidcUserInit {
  sub?: string;
  name?: string;
  email?: string;
  accessToken?: string;
  idToken?: string;
  expired?: boolean;
  refreshToken?: string;
  state?: unknown;
}

export function fakeOidcUser(init: FakeOidcUserInit = {}): OidcUser {
  return {
    profile: {
      sub: init.sub ?? 'oidc-user',
      name: init.name ?? 'Oidc User',
      email: init.email ?? 'oidc@example.com',
    },
    access_token: init.accessToken ?? 'access-token',
    id_token: init.idToken ?? 'id-token',
    refresh_token: init.refreshToken ?? 'refresh-token',
    expired: init.expired ?? false,
    state: init.state,
  } as unknown as OidcUser;
}

type Listener<T extends unknown[]> = (...args: T) => void;

/** Behaviour of the next `UserManager` the fake module constructs. */
export interface FakeOidcScenario {
  storedUser: OidcUser | null;
  callbackUser: OidcUser;
  renewedUser: OidcUser | null;
  renewError: Error | null;
  /** How many renewals fail with `renewError` before they succeed. Default: all of them. */
  renewFailures: number;
  endSessionEndpoint: string | undefined;
}

export class FakeUserManager {
  readonly loaded: Listener<[OidcUser]>[] = [];
  readonly unloaded: Listener<[]>[] = [];
  readonly expiring: Listener<[]>[] = [];
  readonly calls = {
    signinRedirect: [] as unknown[],
    signinRedirectCallback: [] as string[],
    signinSilent: 0,
    signoutRedirect: 0,
    removeUser: 0,
  };
  stored: OidcUser | null;

  readonly events = {
    addUserLoaded: (cb: Listener<[OidcUser]>) => this.loaded.push(cb),
    addUserUnloaded: (cb: Listener<[]>) => this.unloaded.push(cb),
    addAccessTokenExpiring: (cb: Listener<[]>) => this.expiring.push(cb),
  };

  readonly metadataService = {
    getEndSessionEndpoint: () => Promise.resolve(this.scenario.endSessionEndpoint),
  };

  constructor(
    readonly settings: Record<string, unknown>,
    private readonly scenario: FakeOidcScenario
  ) {
    this.stored = scenario.storedUser;
  }

  getUser(): Promise<OidcUser | null> {
    return Promise.resolve(this.stored);
  }

  signinRedirect(args: unknown): Promise<void> {
    this.calls.signinRedirect.push(args);
    return Promise.resolve();
  }

  signinRedirectCallback(url: string): Promise<OidcUser> {
    this.calls.signinRedirectCallback.push(url);
    this.store(this.scenario.callbackUser);
    return Promise.resolve(this.scenario.callbackUser);
  }

  signinSilent(): Promise<OidcUser | null> {
    this.calls.signinSilent++;
    if (this.scenario.renewError && this.calls.signinSilent <= this.scenario.renewFailures) {
      return Promise.reject(this.scenario.renewError);
    }
    this.store(this.scenario.renewedUser);
    return Promise.resolve(this.scenario.renewedUser);
  }

  signoutRedirect(): Promise<void> {
    this.calls.signoutRedirect++;
    this.stored = null;
    return Promise.resolve();
  }

  removeUser(): Promise<void> {
    this.calls.removeUser++;
    this.stored = null;
    this.unloaded.forEach((cb) => cb());
    return Promise.resolve();
  }

  clearStaleState(): Promise<void> {
    return Promise.resolve();
  }

  private store(user: OidcUser | null): void {
    this.stored = user;
    if (user) {
      this.loaded.forEach((cb) => cb(user));
    }
  }
}

/** A fake `oidc-client-ts` module plus access to the managers it created. */
export function createFakeOidcClient(scenario: Partial<FakeOidcScenario> = {}) {
  const fullScenario: FakeOidcScenario = {
    storedUser: null,
    callbackUser: fakeOidcUser(),
    renewedUser: fakeOidcUser({ accessToken: 'renewed-access-token' }),
    renewError: null,
    renewFailures: Number.POSITIVE_INFINITY,
    endSessionEndpoint: 'https://idp.example.com/logout',
    ...scenario,
  };
  const managers: FakeUserManager[] = [];

  class UserManager extends FakeUserManager {
    constructor(settings: Record<string, unknown>) {
      super(settings, fullScenario);
      managers.push(this);
    }
  }
  class WebStorageStateStore {
    constructor(readonly args: unknown) {}
  }

  const module = {
    UserManager,
    WebStorageStateStore,
  } as unknown as typeof import('oidc-client-ts');
  return {
    load: () => Promise.resolve(module),
    scenario: fullScenario,
    manager: (): FakeUserManager => {
      if (managers.length === 0) {
        throw new Error('No UserManager was created');
      }
      return managers[managers.length - 1];
    },
  };
}
