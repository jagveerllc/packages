import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { settingsPages } from '@jagveerllc/platform/settings';
import {
  AppShell,
  ConnectPage,
  HomeScreen,
  type NavItem,
  Workspaces,
} from '@jagveerllc/platform/shell';
import {
  StubAuthProvider,
  type TestSettings,
  provideTestApp,
  testWorkspace,
} from '@jagveerllc/platform/testing';

@Component({ template: 'Page' })
class Page {}

const NAV: NavItem[] = [
  { label: 'Home', link: '/w/ada', exact: true },
  { label: 'New', link: '/w/ada/new', badge: 120, badgeLabel: 'to review' },
  { label: 'Files', link: '/w/ada/files', badge: 0 },
];

@Component({
  imports: [AppShell],
  template: `
    <app-shell
      [nav]="nav()"
      [quiet]="quiet()"
      [offerSignIn]="offerSignIn()"
      [userMenu]="[
        { label: 'Profile', link: '/profile', icon: 'M0 0', testId: 'user-menu-profile' },
      ]"
    >
      <span appbarTools data-testid="tool">Search</span>
      <p pageNotice data-testid="notice">You can read, but not write.</p>
      <aside data-testid="player">Player</aside>
    </app-shell>
  `,
})
class Layout {
  readonly nav = nav;
  readonly quiet = quiet;
  readonly offerSignIn = offerSignIn;
}
const quiet = signal(false);
const nav = signal(NAV);
const offerSignIn = signal(true);

@Component({
  imports: [ConnectPage],
  template: `<app-connect-page
    subtitle="Work with documents."
    access="Documents you can open."
    permissions="Writing is a separate permission."
    example="Summarise the plan"
    >More ways</app-connect-page
  >`,
})
class Connect {}

async function open(
  url: string,
  options: {
    signedIn?: boolean;
    settings?: boolean | 'the whole app';
    account?: TestSettings['account'];
    customization?: TestSettings['customization'];
  } = {}
) {
  const auth = new StubAuthProvider();
  if (options.signedIn !== false) auth.signIn();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        auth,
        config: {
          customization: options.customization,
          ...(options.account && { account: options.account }),
        },
      }),
      provideRouter([
        {
          path: '',
          component: Layout,
          children: [
            { path: 'w/:slug', component: Page },
            { path: 'w/:slug/new', component: Page },
            { path: 'w/:slug/files', component: Page, data: { layout: 'full' } },
            { path: 'connect', component: Connect },
            ...(options.settings === false
              ? []
              : [
                  settingsPages(
                    [],
                    options.settings === 'the whole app' ? { label: 'All pages' } : undefined
                  ),
                ]),
          ],
        },
      ]),
    ],
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
  const workspaces = TestBed.inject(Workspaces);
  if (options.signedIn !== false) workspaces.setWorkspaces([testWorkspace()]);
  const harness = await RouterTestingHarness.create(url);
  const root = harness.fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!;
  const click = async (selector: string) => {
    find(selector).click();
    await harness.fixture.whenStable();
  };
  const items = (nav = 'header nav') =>
    [...root.querySelectorAll(`${nav} a`)].map((a) => a.textContent!.replace(/\s+/g, ' ').trim());
  await harness.fixture.whenStable();
  return { harness, root, find, click, items, auth, workspaces, router: TestBed.inject(Router) };
}

describe('AppShell', () => {
  beforeEach(() => {
    quiet.set(false);
    nav.set(NAV);
    offerSignIn.set(true);
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists the pages, marks the open one and says what a number counts', async () => {
    const app = await open('/w/ada/new');
    expect(app.items()).toEqual(['Home', 'New 99+(120 to review)', 'Files']);
    const current = [...app.root.querySelectorAll('header nav [aria-current="page"]')];
    expect(current.map((a) => a.getAttribute('href'))).toEqual(['/w/ada/new']);
    expect(app.find('.appbar-brand').getAttribute('href')).toBe('/w/ada');
    expect(app.find('.appbar-brand').getAttribute('aria-label')).toBe('Example home');
    expect(app.find('footer').textContent).toContain('Example · v1.0.0');
  });

  it('hides and orders pages as the instance says', async () => {
    const app = await open('/w/ada', {
      customization: { navigation: { hidden: ['new'], order: ['files'] } },
    });
    expect(app.items()).toEqual(['Files', 'Home']);
  });

  it('gives a page the whole window when its route asks for it', async () => {
    const app = await open('/w/ada/files');
    expect(app.find('footer')).toBeNull();
    expect(app.find('app-shell').className).toContain('h-dvh');
    // What the app put between the page and the footer stays while pages change.
    const player = app.find('[data-testid="player"]');
    await app.harness.navigateByUrl('/w/ada');
    expect(app.find('footer')).not.toBeNull();
    expect(app.find('[data-testid="player"]')).toBe(player);
    expect(app.find('header [data-testid="tool"]')).not.toBeNull();
    expect(app.find('main > [data-testid="notice"]')).not.toBeNull();
  });

  it('has no menu button when there is nothing in the menu', async () => {
    nav.set([]);
    const app = await open('/w/ada');
    expect(app.find('[data-testid="app-menu"]')).toBeNull();
    expect(app.find('[data-testid="user-menu"]')).not.toBeNull();
  });

  it('opens the menu of a small screen over a page that cannot be used meanwhile', async () => {
    const app = await open('/w/ada');
    await app.click('[data-testid="app-menu"]');
    expect(app.items('#app-menu')).toHaveLength(3);
    expect(app.find('main').hasAttribute('inert')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await app.harness.fixture.whenStable();
    expect(app.find('#app-menu')).toBeNull();

    await app.click('[data-testid="app-menu"]');
    await app.click('footer');
    expect(app.find('#app-menu')).toBeNull();

    await app.click('[data-testid="app-menu"]');
    await app.router.navigateByUrl('/w/ada/new');
    await app.harness.fixture.whenStable();
    expect(app.find('#app-menu')).toBeNull();
    expect(app.find('main').hasAttribute('inert')).toBe(false);
  });

  it('leaves only the page to the keyboard when it covers the window', async () => {
    const app = await open('/w/ada');
    quiet.set(true);
    await app.harness.fixture.whenStable();
    for (const part of ['.skip-link', 'header', 'footer']) {
      expect(app.find(part).hasAttribute('inert')).toBe(true);
    }
    expect(app.find('main').hasAttribute('inert')).toBe(false);
  });

  it('offers a visitor to sign in and come back here', async () => {
    const app = await open('/w/ada/new', { signedIn: false });
    const login = vi.spyOn(app.auth, 'login');
    expect(app.find('[data-testid="user-menu"]')).toBeNull();
    await app.click('[data-testid="sign-in"]');
    expect(login).toHaveBeenCalledWith('/w/ada/new');
  });

  it('has no button to sign in on a site without accounts', async () => {
    offerSignIn.set(false);
    const app = await open('/w/ada/new', { signedIn: false });
    expect(app.find('[data-testid="sign-in"]')).toBeNull();
    expect(app.items()).toContain('Files');
  });

  it("has the app's own items, the settings, the account and signing out in the person's menu", async () => {
    const app = await open('/w/ada');
    await app.click('[data-testid="user-menu"]');
    const ids = [...app.root.querySelectorAll('[role="menu"] [data-testid]')].map((el) =>
      el.getAttribute('data-testid')
    );
    expect(ids).toEqual([
      'user-menu-profile',
      'user-menu-settings',
      'user-menu-account',
      'sign-out',
    ]);
    const account = new URL(app.find('[data-testid="user-menu-account"]').getAttribute('href')!);
    expect(account.pathname).toBe('/');
    expect(account.searchParams.get('return')).toBe(location.href);
    const logout = vi.spyOn(app.auth, 'logout');
    await app.click('[data-testid="sign-out"]');
    expect(logout).toHaveBeenCalled();
    expect(app.find('[role="menu"]')).toBeNull();
  });

  it('leaves out pages the app does not have, and the account center in itself', async () => {
    const app = await open('/w/ada', { settings: false, account: {} });
    await app.click('[data-testid="user-menu"]');
    const ids = [...app.root.querySelectorAll('[role="menu"] [data-testid]')].map((el) =>
      el.getAttribute('data-testid')
    );
    expect(ids).toEqual(['user-menu-profile', 'sign-out']);
    expect(app.root.querySelectorAll('[role="menu"] .menu-separator')).toHaveLength(2);
  });
});

describe('UserMenu', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has no link to the settings where they are the whole navigation', async () => {
    const app = await open('/w/ada', { settings: 'the whole app' });
    await app.click('[data-testid="user-menu"]');
    expect(app.find('[data-testid="user-menu-profile"]')).not.toBeNull();
    expect(app.find('[data-testid="user-menu-settings"]')).toBeNull();
  });
});

describe('ConnectPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has the address or the command for each assistant', async () => {
    const app = await open('/connect');
    const value = () => app.find<HTMLInputElement>('[data-testid="connector-value"]').value;
    expect(value()).toBe(`${location.origin}/mcp`);
    expect(app.find('[data-testid="assistant-link"]').getAttribute('href')).toContain(
      'chatgpt.com'
    );
    await app.router.navigateByUrl('/connect?client=gemini');
    await app.harness.fixture.whenStable();
    expect(value()).toBe(`${location.origin}/mcp`);
    expect(app.find('[data-testid="assistant-link"]').getAttribute('href')).toContain(
      'gemini.google.com/customize/connectors'
    );
    await app.router.navigateByUrl('/connect?client=claude-code');
    await app.harness.fixture.whenStable();
    expect(value()).toBe(`claude mcp add --transport http example ${location.origin}/mcp`);
    await app.router.navigateByUrl('/connect?client=codex');
    await app.harness.fixture.whenStable();
    expect(value()).toBe(`codex mcp add example --url ${location.origin}/mcp`);
    expect(app.find('[aria-label="Assistant"] [aria-current="page"]').textContent).toContain(
      'Codex'
    );
  });

  it("says what this app's assistants can do and where to end their access", async () => {
    const app = await open('/connect');
    for (const text of [
      'Work with documents.',
      'Writing is a separate permission.',
      '“Summarise the plan”',
      'More ways',
    ]) {
      expect(app.root.textContent).toContain(text);
    }
    const manage = new URL(app.find<HTMLAnchorElement>('[data-testid="manage-connections"]').href);
    expect(manage.origin + manage.pathname).toBe('https://account.example.com/account/connections');
    expect(manage.searchParams.get('product')).toBe('example');
  });

  it('has the home screen in the menu of a visitor’s phone, and suggests it above an ordinary page', async () => {
    Object.defineProperty(navigator, 'standalone', { value: false, configurable: true });
    document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="/m">');
    localStorage.setItem('example.homeScreen', '0');
    try {
      const app = await open('/connect', { signedIn: false });
      expect(app.find('main [data-testid="home-screen-suggestion"]')).not.toBeNull();
      await app.click('[data-testid="app-menu"]');
      await app.click('[data-testid="menu-home-screen"]');
      expect(TestBed.inject(HomeScreen).explained()).toBe(true);
      expect(app.find('#app-menu')).toBeNull();

      TestBed.resetTestingModule();
      localStorage.setItem('example.homeScreen', '0');
      const editor = await open('/w/ada/files');
      expect(editor.find('[data-testid="home-screen-suggestion"]')).toBeNull();
      await editor.click('[data-testid="app-menu"]');
      expect(editor.find('[data-testid="menu-home-screen"]')).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'standalone');
      document.querySelector('link[rel="manifest"]')?.remove();
      localStorage.clear();
    }
  });
});
