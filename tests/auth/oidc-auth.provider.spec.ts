import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  provideTestConfig,
  testConfig,
  createFakeOidcClient,
  fakeOidcUser,
  FakeOidcScenario,
} from '@jagveerllc/platform/testing';
import { OIDC_CLIENT, OidcAuthProvider } from '@jagveerllc/platform/auth';
import { ToastService } from '@jagveerllc/platform/ui';

const { signIn } = testConfig();

function setup(scenario: Partial<FakeOidcScenario> = {}) {
  const fake = createFakeOidcClient(scenario);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      { provide: OIDC_CLIENT, useValue: fake.load },
    ],
  });
  return { provider: TestBed.inject(OidcAuthProvider), fake };
}

describe('OidcAuthProvider', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it.each([
    [new Error('No matching state found in storage'), 'expired or was already used'],
    [Object.assign(new Error('Code not valid'), { error: 'invalid_grant' }), 'expired'],
    [Object.assign(new Error('access_denied'), { error: 'access_denied' }), 'was cancelled'],
    [new TypeError('Failed to fetch'), 'unreachable'],
    [new Error('id_token iss mismatch'), 'could not be completed'],
  ])('says in plain words why a sign-in failed: %s', async (cause, message) => {
    const { provider, fake } = setup();
    await provider.login('/w/team');
    vi.spyOn(fake.manager(), 'signinRedirectCallback').mockRejectedValueOnce(cause);
    const failure = await provider
      .completeSignIn(location.origin + '/auth/callback')
      .catch((error: unknown) => error as Error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(message);
    expect((failure as Error).cause).toBe(cause);
  });

  it('preserves the deep link for an explicit retry, then forgets it on completion', async () => {
    const { provider, fake } = setup({
      callbackUser: fakeOidcUser({ state: { returnUrl: '/home' } }),
    });
    const path = '/w/team/report?mode=edit#details';
    await Promise.all([provider.login(path), provider.login('/')]);
    expect(fake.manager().calls.signinRedirect).toHaveLength(1);
    vi.spyOn(fake.manager(), 'signinRedirectCallback').mockRejectedValueOnce(new Error('offline'));
    await expect(provider.completeSignIn(location.origin + '/auth/callback')).rejects.toThrow(
      'Sign-in could not be completed. Try again.'
    );
    expect(provider.pendingSignInDestination()).toBe(path);
    await provider.login(provider.pendingSignInDestination());
    expect(fake.manager().calls.signinRedirect[1]).toEqual({ state: { returnUrl: path } });
    expect(await provider.completeSignIn(location.origin + '/auth/callback')).toBe('/home');
    expect(provider.pendingSignInDestination()).toBe('/');
  });

  it.each(['/signin?returnUrl=/signin', '/auth/callback#code', '//example.com', '/\\example.com'])(
    'cannot sign in with a recursive or external destination %s',
    async (path) => {
      const { provider, fake } = setup();
      await provider.login(path);
      expect(provider.pendingSignInDestination()).toBe('/');
      expect(fake.manager().calls.signinRedirect).toEqual([{ state: { returnUrl: '/' } }]);
    }
  );

  it('configures authorization code + PKCE, renewing tokens itself', async () => {
    const { provider, fake } = setup();

    await provider.init();

    const settings = fake.manager().settings;
    expect(settings).toMatchObject({
      authority: signIn.authority,
      client_id: signIn.clientId,
      redirect_uri: `${location.origin}/auth/callback`,
      post_logout_redirect_uri: `${location.origin}/`,
      response_type: 'code',
      scope: 'openid profile email',
      automaticSilentRenew: false,
    });
    expect(String(settings['scope'])).not.toContain('offline_access');
  });

  it('starts signed out when nothing is stored', async () => {
    const { provider } = setup();
    expect(provider.loading()).toBe(true);

    await provider.init();

    expect(provider.loading()).toBe(false);
    expect(provider.isAuthenticated()).toBe(false);
    expect(await provider.getAccessToken()).toBeNull();
  });

  it('restores a stored session', async () => {
    const { provider } = setup({
      storedUser: fakeOidcUser({ name: 'Ada', email: 'ada@example.com' }),
    });

    await provider.init();

    expect(provider.isAuthenticated()).toBe(true);
    expect(provider.user()).toEqual({
      sub: 'oidc-user',
      name: 'Ada',
      email: 'ada@example.com',
      picture: null,
    });
    expect(await provider.getAccessToken()).toBe('access-token');
  });

  it('renews an expired session with the refresh token', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser({ expired: true }) });

    await provider.init();

    expect(fake.manager().calls.signinSilent).toBe(1);
    expect(provider.isAuthenticated()).toBe(true);
    expect(await provider.getAccessToken()).toBe('renewed-access-token');
  });

  it('retries a failed renewal at start-up once, then clears the session and leaves sign-in to the guards', async () => {
    const { provider, fake } = setup({
      storedUser: fakeOidcUser({ expired: true }),
      renewError: oauthError('invalid_grant'),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    await provider.init();

    expect(fake.manager().calls.signinSilent).toBe(2);
    expect(fake.manager().calls.removeUser).toBe(1);
    expect(provider.isAuthenticated()).toBe(false);
    expect(provider.loading()).toBe(false);
    // A navigation now would wait for the guards, which wait for init(): the page stayed blank.
    expect(navigate).not.toHaveBeenCalled();
    expect(await provider.getAccessToken()).toBeNull();
    expect(fake.manager().calls.signinSilent).toBe(2); // no loop
  });

  it('after start-up, a refused renewal clears the session and goes to sign-in with the current URL', async () => {
    const { provider, fake } = setup({
      storedUser: fakeOidcUser(),
      renewError: oauthError('invalid_grant'),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await provider.init();

    expect(await provider.refreshToken()).toBe(false);

    expect(fake.manager().calls.signinSilent).toBe(2);
    expect(provider.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(['/signin'], { queryParams: { returnUrl: '/' } });
    expect(TestBed.inject(ToastService).toasts()).toMatchObject([
      { type: 'error', message: 'You are signed out. Please sign in again.' },
    ]);
  });

  it('recovers when the retry succeeds (another tab had spent the refresh token)', async () => {
    const { provider, fake } = setup({
      storedUser: fakeOidcUser({ expired: true }),
      renewError: oauthError('invalid_grant'),
      renewFailures: 1,
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await provider.init();

    expect(fake.manager().calls.signinSilent).toBe(2);
    expect(fake.manager().calls.removeUser).toBe(0);
    expect(await provider.getAccessToken()).toBe('renewed-access-token');
  });

  it('keeps the session through network errors, retrying with a short backoff', async () => {
    vi.useFakeTimers();
    try {
      const { provider, fake } = setup({
        storedUser: fakeOidcUser(),
        renewError: new TypeError('Failed to fetch'),
        renewFailures: 2,
      });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await provider.init();

      const renewed = provider.refreshToken();
      await vi.runAllTimersAsync();

      expect(await renewed).toBe(true);
      expect(fake.manager().calls.signinSilent).toBe(3);
      expect(fake.manager().calls.removeUser).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never signs out for a network error, even when it lasts', async () => {
    vi.useFakeTimers();
    try {
      const { provider, fake } = setup({
        storedUser: fakeOidcUser(),
        renewError: new TypeError('Failed to fetch'),
      });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await provider.init();

      const renewed = provider.refreshToken();
      await vi.runAllTimersAsync();

      expect(await renewed).toBe(false);
      expect(fake.manager().calls.signinSilent).toBe(4); // first try plus three retries
      expect(fake.manager().calls.removeUser).toBe(0);
      expect(provider.isAuthenticated()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses a token another tab renewed instead of spending the refresh token again', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser({ accessToken: 'mine' }) });
    await provider.init();

    fake.manager().stored = fakeOidcUser({ accessToken: 'from-another-tab' });
    expect(await provider.refreshToken()).toBe(true);

    expect(fake.manager().calls.signinSilent).toBe(0);
    expect(await provider.getAccessToken()).toBe('from-another-tab');
  });

  it('renews when the access token is about to expire', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser() });
    await provider.init();

    fake.manager().expiring.forEach((cb) => cb());
    await vi.waitFor(() => expect(fake.manager().calls.signinSilent).toBe(1));
    expect(await provider.getAccessToken()).toBe('renewed-access-token');
  });

  describe('a session that cannot be renewed', () => {
    it('ends at once when another tab signed out, without the hidden iframe', async () => {
      const { provider, fake } = setup({ storedUser: fakeOidcUser() });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await provider.init();

      fake.manager().stored = null;
      expect(await provider.refreshToken()).toBe(false);

      expect(fake.manager().calls.signinSilent).toBe(0);
      expect(provider.isAuthenticated()).toBe(false);
      expect(navigate).toHaveBeenCalledWith(['/signin'], { queryParams: { returnUrl: '/' } });
    });

    it('lasts until its access token expires when there is no refresh token', async () => {
      const user = fakeOidcUser({ refreshToken: '' });
      const { provider, fake } = setup({ storedUser: user });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await provider.init();

      fake.manager().expiring.forEach((cb) => cb());
      expect(await provider.refreshToken()).toBe(false);
      expect(await provider.getAccessToken()).toBe('access-token');
      expect(navigate).not.toHaveBeenCalled();

      Object.assign(user, { expired: true });
      expect(await provider.getAccessToken()).toBeNull();

      expect(fake.manager().calls.signinSilent).toBe(0);
      expect(fake.manager().calls.removeUser).toBe(1);
      expect(navigate).toHaveBeenCalledTimes(1);
    });

    it('starts signed out when it expired while the app was closed', async () => {
      const { provider, fake } = setup({
        storedUser: fakeOidcUser({ expired: true, refreshToken: '' }),
      });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

      await provider.init();

      expect(provider.isAuthenticated()).toBe(false);
      expect(fake.manager().calls.signinSilent).toBe(0);
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe('other tabs', () => {
    const key = `oidc.user:${signIn.authority}:${signIn.clientId}`;

    async function signedIn() {
      const { provider, fake } = setup({ storedUser: fakeOidcUser() });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      await provider.init();
      const change = (
        stored: ReturnType<typeof fakeOidcUser> | null,
        changed: string | null = key
      ) => {
        fake.manager().stored = stored;
        window.dispatchEvent(new StorageEvent('storage', { key: changed }));
      };
      return { provider, fake, navigate, change };
    }

    it.each([
      ['the session', key],
      ['the whole storage', null],
    ])('signs out when another tab removes %s', async (_what, changed) => {
      const { provider, navigate, change } = await signedIn();
      change(null, changed);
      await vi.waitFor(() => expect(provider.isAuthenticated()).toBe(false));
      expect(navigate).toHaveBeenCalledWith(['/signin'], { queryParams: { returnUrl: '/' } });
    });

    it('signs out, and keeps the new session, when another tab signs in as someone else', async () => {
      const { provider, fake, change } = await signedIn();
      change(fakeOidcUser({ sub: 'someone-else' }));
      await vi.waitFor(() => expect(provider.isAuthenticated()).toBe(false));
      expect(fake.manager().calls.removeUser).toBe(0);
    });

    it('goes on when the same person signs in again in another tab, and only then', async () => {
      const { provider, fake, change } = await signedIn();
      change(null);
      await vi.waitFor(() => expect(provider.isAuthenticated()).toBe(false));
      change(fakeOidcUser({ sub: 'someone-else' }));
      await new Promise((resolve) => setTimeout(resolve));
      expect(provider.isAuthenticated()).toBe(false);
      change(fakeOidcUser({ accessToken: 'new-session' }));
      await vi.waitFor(async () => expect(await provider.getAccessToken()).toBe('new-session'));

      fake.scenario.renewError = oauthError('invalid_grant');
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await provider.refreshToken();
      expect(provider.isAuthenticated()).toBe(false);
      change(fakeOidcUser({ accessToken: 'third-session' }));
      await vi.waitFor(async () => expect(await provider.getAccessToken()).toBe('third-session'));
    });

    it('takes over a token another tab renewed', async () => {
      const { provider, navigate, change } = await signedIn();
      change(fakeOidcUser({ accessToken: 'from-another-tab' }));
      await vi.waitFor(async () =>
        expect(await provider.getAccessToken()).toBe('from-another-tab')
      );
      expect(navigate).not.toHaveBeenCalled();
    });

    it('ignores other keys, and stops listening when the app is destroyed', async () => {
      const { provider, change } = await signedIn();
      change(null, 'theme');
      await new Promise((resolve) => setTimeout(resolve));
      expect(provider.isAuthenticated()).toBe(true);
      TestBed.resetTestingModule();
      change(null);
      await new Promise((resolve) => setTimeout(resolve));
      expect(provider.isAuthenticated()).toBe(true);
    });

    it('knows which rejected tokens were already replaced', async () => {
      const { provider, fake } = await signedIn();
      expect(await provider.tokenReplaced('access-token')).toBe(false);
      expect(await provider.tokenReplaced('an-older-token')).toBe(true);
      fake.manager().stored = fakeOidcUser({ sub: 'someone-else', accessToken: 'theirs' });
      expect(await provider.tokenReplaced('access-token')).toBe(false);
      fake.manager().stored = fakeOidcUser({ accessToken: 'from-another-tab' });
      expect(await provider.tokenReplaced('access-token')).toBe(true);
      expect(await provider.getAccessToken()).toBe('from-another-tab');
    });
  });

  it('asks for the credentials again when told to', async () => {
    const { provider, fake } = setup();
    await provider.login('/profile', { reauthenticate: true });
    expect(fake.manager().calls.signinRedirect).toEqual([
      { state: { returnUrl: '/profile' }, prompt: 'login', max_age: 0 },
    ]);
  });

  it('redirects to the IdP with the return URL in state', async () => {
    const { provider, fake } = setup();

    await provider.login('/projects/42');

    expect(fake.manager().calls.signinRedirect).toEqual([{ state: { returnUrl: '/projects/42' } }]);
  });

  it('completes the redirect and returns the stored URL', async () => {
    const { provider, fake } = setup({
      callbackUser: fakeOidcUser({ state: { returnUrl: '/teams' } }),
    });

    const returnUrl = await provider.completeSignIn(
      location.origin + '/auth/callback?code=c&state=s'
    );

    expect(fake.manager().calls.signinRedirectCallback).toEqual([
      location.origin + '/auth/callback?code=c&state=s',
    ]);
    expect(returnUrl).toBe('/teams');
    expect(provider.isAuthenticated()).toBe(true);
  });

  it('ignores return URLs that point off-site', async () => {
    const { provider } = setup({
      callbackUser: fakeOidcUser({ state: { returnUrl: '//evil.example.com' } }),
    });

    expect(await provider.completeSignIn(location.origin + '/auth/callback?code=c')).toBe('/');
  });

  it('logs out through the end-session endpoint when the IdP has one', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser() });
    await provider.init();

    await provider.logout();

    expect(fake.manager().calls.signoutRedirect).toBe(1);
  });

  it('logs out locally and goes home when there is no end-session endpoint', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser(), endSessionEndpoint: undefined });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await provider.init();

    await provider.logout();

    expect(fake.manager().calls.signoutRedirect).toBe(0);
    expect(fake.manager().calls.removeUser).toBe(1);
    expect(provider.isAuthenticated()).toBe(false);
    expect(navigate).toHaveBeenCalledWith('/');
  });

  it('can send the user to sign-in with a return URL after a local sign-out', async () => {
    const { provider } = setup({ storedUser: fakeOidcUser() });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await provider.init();

    await provider.logout({ endSession: false, returnUrl: '/w/acme/projects/1' });

    expect(navigate).toHaveBeenCalledWith(['/signin'], {
      queryParams: { returnUrl: '/w/acme/projects/1' },
    });
  });

  it('signs out locally without visiting the IdP when endSession is false', async () => {
    const { provider, fake } = setup({ storedUser: fakeOidcUser() });
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await provider.init();

    await provider.logout({ endSession: false });

    expect(fake.manager().calls.signoutRedirect).toBe(0);
    expect(fake.manager().calls.removeUser).toBe(1);
    expect(provider.isAuthenticated()).toBe(false);
  });

  it('stays signed out (and not loading) when the client fails to initialise', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestConfig(),
        { provide: OIDC_CLIENT, useValue: () => Promise.reject(new Error('chunk load failed')) },
      ],
    });
    const provider = TestBed.inject(OidcAuthProvider);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await provider.init();

    expect(provider.loading()).toBe(false);
    expect(provider.isAuthenticated()).toBe(false);
    await expect(provider.login('/')).rejects.toThrow('could not be initialised');
  });

  it('tries again when the client could not be loaded the first time', async () => {
    const fake = createFakeOidcClient({ storedUser: fakeOidcUser() });
    const load = vi.fn(fake.load).mockRejectedValueOnce(new Error('offline'));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideTestConfig(), { provide: OIDC_CLIENT, useValue: load }],
    });
    const provider = TestBed.inject(OidcAuthProvider);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await provider.init();
    expect(provider.isAuthenticated()).toBe(false);
    await provider.init();
    expect(provider.isAuthenticated()).toBe(true);
    await provider.init();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('opens the page anew when the file of the client is gone, and calls nobody signed out', async () => {
    const missing = vi.fn((event: Event) => event.preventDefault());
    addEventListener('app-file-missing', missing);
    try {
      const gone = new TypeError('Failed to fetch dynamically imported module: /chunk-A.js');
      TestBed.configureTestingModule({
        providers: [
          provideRouter([]),
          provideTestConfig(),
          { provide: OIDC_CLIENT, useValue: () => Promise.reject(gone) },
        ],
      });
      const provider = TestBed.inject(OidcAuthProvider);
      const ready = vi.fn();
      void provider.init().then(ready);
      await vi.waitFor(() => expect(missing).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve));
      expect(ready).not.toHaveBeenCalled();
      expect(provider.loading()).toBe(true);
    } finally {
      removeEventListener('app-file-missing', missing);
    }
  });
});

/** An OAuth error as oidc-client-ts reports it (`ErrorResponse.error`). */
function oauthError(code: string): Error {
  return Object.assign(new Error(code), { error: code });
}

it('refuses the wrong callback origin or path before exchanging a code', async () => {
  const { provider, fake } = setup();
  await provider.init();
  for (const url of ['https://other.example/auth/callback', location.origin + '/signin']) {
    await expect(provider.completeSignIn(url)).rejects.toThrow(
      'Unexpected sign-in callback location.'
    );
  }
  expect(fake.manager().calls.signinRedirectCallback).toHaveLength(0);
});

it('does not leak a pending destination or transaction state across clients', async () => {
  const { provider, fake } = setup();
  await provider.login('/w/original');
  const other = createFakeOidcClient();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig({
        signIn: { authority: 'https://login.example.com/realms/example', clientId: 'sibling' },
      }),
      { provide: OIDC_CLIENT, useValue: other.load },
    ],
  });
  const sibling = TestBed.inject(OidcAuthProvider);
  await sibling.init();
  expect(sibling.pendingSignInDestination()).toBe('/');
  expect(other.manager().settings['stateStore']).not.toEqual(fake.manager().settings['stateStore']);
  sessionStorage.clear();
});
