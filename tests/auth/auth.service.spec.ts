import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import {
  provideTestConfig,
  createFakeOidcClient,
  provideStubAuth,
  StubAuthProvider,
} from '@jagveerllc/platform/testing';
import { ToastService, UnsavedChanges } from '@jagveerllc/platform/ui';
import {
  AUTH_PROVIDER,
  AuthService,
  DeviceDrafts,
  OIDC_CLIENT,
  OidcAuthProvider,
} from '@jagveerllc/platform/auth';

describe('AuthService', () => {
  it('signs in with OpenID Connect unless a test says otherwise', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestConfig(),
        { provide: OIDC_CLIENT, useValue: createFakeOidcClient().load },
      ],
    });
    expect(TestBed.inject(AUTH_PROVIDER)).toBeInstanceOf(OidcAuthProvider);
  });

  describe('facade', () => {
    let stub: StubAuthProvider;
    let auth: AuthService;

    beforeEach(() => {
      stub = new StubAuthProvider();
      TestBed.configureTestingModule({
        providers: [provideRouter([]), provideTestConfig(), provideStubAuth(stub)],
      });
      auth = TestBed.inject(AuthService);
    });

    it('derives display fields from the provider user', () => {
      expect(auth.displayName()).toBe('Anonymous');
      expect(auth.userId()).toBeNull();

      stub.signIn({
        sub: 'abc',
        name: null,
        email: 'ada@example.com',
        picture: 'https://img/a.png',
      });

      expect(auth.isAuthenticated()).toBe(true);
      expect(auth.displayName()).toBe('ada@example.com');
      expect(auth.email()).toBe('ada@example.com');
      expect(auth.avatarUrl()).toBe('https://img/a.png');
      expect(auth.userId()).toBe('abc');
    });

    it('logs in back to the current URL by default', async () => {
      const login = vi.spyOn(stub, 'login');
      vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/teams');

      await auth.login();
      await auth.login('/projects/1');

      expect(login.mock.calls).toEqual([['/teams'], ['/projects/1']]);
    });

    it('tells the user when sign-in cannot start', async () => {
      vi.spyOn(stub, 'login').mockRejectedValue(new Error('discovery failed'));
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const toast = vi.spyOn(TestBed.inject(ToastService), 'error');

      await expect(auth.login('/teams')).resolves.toBeUndefined();

      expect(toast).toHaveBeenCalledWith(
        'Sign-in is unavailable right now. Please try again later.'
      );
    });

    it('signs out once when asked repeatedly at the same time', async () => {
      const logout = vi.spyOn(stub, 'logout');

      await Promise.all([auth.logout(), auth.logout(), auth.logout()]);

      expect(logout).toHaveBeenCalledTimes(1);
      expect(auth.signingOut()).toBe(false);
    });

    it('asks about unsaved work once, before anything is lost', async () => {
      const logout = vi.spyOn(stub, 'logout');
      const drafts = vi.spyOn(TestBed.inject(DeviceDrafts), 'clear');
      const unsaved = TestBed.inject(UnsavedChanges);
      unsaved.add({ dirty: () => true });
      const leave = vi.spyOn(unsaved, 'confirmLeave').mockResolvedValueOnce(false);

      await auth.logout();
      expect(logout).not.toHaveBeenCalled();
      expect(drafts).not.toHaveBeenCalled();
      expect(unsaved.any()).toBe(true);

      leave.mockResolvedValueOnce(true);
      await auth.logout();
      expect(logout).toHaveBeenCalledOnce();
      expect(drafts).toHaveBeenCalledOnce();
      // The page that opens next asks nothing.
      expect(unsaved.any()).toBe(false);
    });

    it('does first what has to be done in the name of the person, but never waits for long', async () => {
      vi.useFakeTimers();
      try {
        const logout = vi.spyOn(stub, 'logout');
        const task = vi.fn(() => new Promise(() => undefined));
        auth.beforeSignOut(task);
        auth.beforeSignOut(() => Promise.reject(new Error('offline')));

        const done = auth.logout();
        await vi.advanceTimersByTimeAsync(0);
        expect(task).toHaveBeenCalledOnce();
        expect(logout).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(3_000);
        await done;
        expect(logout).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it('delegates tokens to the provider', async () => {
      stub.token = 'abc';
      expect(await auth.getAccessToken()).toBe('abc');
    });
  });
});
