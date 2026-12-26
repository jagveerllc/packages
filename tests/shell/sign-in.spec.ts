import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { OidcAuthProvider, authGuard, signedInMatch } from '@jagveerllc/platform/auth';
import { signInRoutes } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

@Component({ template: 'Page' })
class Page {}
@Component({ template: 'Landing' })
class Landing {}

function setup(oidc: object = {}, tagline?: string) {
  const auth = new StubAuthProvider();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth, config: { customization: { branding: { tagline } } } }),
      provideRouter(
        [
          ...signInRoutes('Play and publish games.'),
          { path: '', pathMatch: 'full', canMatch: [signedInMatch], component: Page },
          { path: '', pathMatch: 'full', component: Landing },
          { path: 'settings', canActivate: [authGuard], component: Page },
        ],
        withComponentInputBinding()
      ),
      {
        provide: OidcAuthProvider,
        useValue: { pendingSignInDestination: () => '/w/team', ...oidc },
      },
    ],
  });
  return { auth, router: TestBed.inject(Router) };
}

describe('signing in', () => {
  it('takes a visitor to the sign-in page and remembers where they wanted to go', async () => {
    const { auth, router } = setup();
    const login = vi.spyOn(auth, 'login');
    const harness = await RouterTestingHarness.create('/settings?tab=keys');
    expect(router.url).toBe('/signin?returnUrl=%2Fsettings%3Ftab%3Dkeys');
    const page = harness.routeNativeElement!;
    expect(page.querySelector('h1')?.textContent).toContain('Sign in to Example');
    expect(page.textContent).toContain('Play and publish games.');
    page.querySelector<HTMLButtonElement>('[data-testid="sign-in"]')!.click();
    await harness.fixture.whenStable();
    expect(login).toHaveBeenCalledWith('/settings?tab=keys');
  });

  it('keeps invitations out of the query, including retry links', async () => {
    const path = '/settings?tab=keys#invite=private';
    const { auth, router } = setup({
      pendingSignInDestination: () => path,
      completeSignIn: () => Promise.reject(new Error('Expired')),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const login = vi.spyOn(auth, 'login');
    const harness = await RouterTestingHarness.create(path);
    expect(router.url.split('#')[0]).toBe('/signin?returnUrl=%2Fsettings%3Ftab%3Dkeys');
    harness
      .routeNativeElement!.querySelector<HTMLButtonElement>('[data-testid="sign-in"]')!
      .click();
    await harness.fixture.whenStable();
    expect(login).toHaveBeenCalledWith(path);
    await harness.navigateByUrl('/auth/callback?code=1');
    await harness.fixture.whenStable();
    const link = harness.routeNativeElement!.querySelector<HTMLAnchorElement>('a')!;
    expect(link.search).not.toContain('private');
    expect(link.hash).toBe('#invite=private');
    auth.signIn();
    await harness.navigateByUrl(link.pathname + link.search + link.hash);
    expect(router.url).toBe(path);
  });

  it("says the instance's own words", async () => {
    setup({}, 'The arcade of the poetry club.');
    const harness = await RouterTestingHarness.create('/signin');
    expect(harness.routeNativeElement!.textContent).toContain('The arcade of the poetry club.');
    expect(harness.routeNativeElement!.textContent).not.toContain('Play and publish games.');
  });

  it('waits for a stored session before it decides', async () => {
    const { auth, router } = setup();
    let restore!: () => void;
    vi.spyOn(auth, 'init').mockReturnValue(new Promise((resolve) => (restore = resolve)));
    const opened = RouterTestingHarness.create('/settings');
    auth.signIn();
    restore();
    await opened;
    expect(router.url).toBe('/settings');
  });

  it('sends someone who is signed in past the sign-in page, never to another site', async () => {
    const { auth, router } = setup();
    auth.signIn();
    const harness = await RouterTestingHarness.create('/signin?returnUrl=%2Fsettings');
    expect(router.url).toBe('/settings');
    await harness.navigateByUrl('/signin?returnUrl=https:%2F%2Fevil.example');
    expect(router.url).toBe('/');
    expect(harness.routeNativeElement!.textContent).toBe('Page');
  });

  it('shows visitors another page at the same address', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/');
    expect(harness.routeNativeElement!.textContent).toBe('Landing');
  });

  it('returns to where signing in started', async () => {
    const { auth, router } = setup({ completeSignIn: async () => '/settings' });
    auth.signIn();
    await RouterTestingHarness.create('/auth/callback?code=1');
    await vi.waitFor(() => expect(router.url).toBe('/settings'));
  });

  it('says why signing in failed, and tries again for the same page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const login = vi.fn().mockRejectedValue(new Error('discovery failed'));
    setup({
      completeSignIn: () => Promise.reject(new Error('This sign-in expired.')),
      login,
    });
    const harness = await RouterTestingHarness.create('/auth/callback?code=1');
    await harness.fixture.whenStable();
    const alert = harness.routeNativeElement!.querySelector('[role=alert]')!;
    expect(alert.textContent).toContain('This sign-in expired.');
    expect(alert.querySelector('a')!.getAttribute('href')).toBe('/signin?returnUrl=%2Fw%2Fteam');
    const retry = alert.querySelector('button')!;
    retry.click();
    await harness.fixture.whenStable();
    expect(login).toHaveBeenCalledWith('/w/team');
    expect(alert.textContent).toContain('The sign-in service is unreachable.');
    expect(retry.disabled).toBe(false);
  });
});
