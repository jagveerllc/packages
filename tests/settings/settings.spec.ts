import { HttpTestingController } from '@angular/common/http/testing';
import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, type Routes, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { authGuard } from '@jagveerllc/platform/auth';
import { configureRegion } from '@jagveerllc/platform/i18n';
import { Preferences, onOff } from '@jagveerllc/platform/preferences';
import {
  SettingSwitch,
  settingsPages,
  workspaceSettingsPages,
} from '@jagveerllc/platform/settings';
import {
  HomeScreen,
  type WorkspaceRole,
  Workspaces,
  instanceRoutes,
  workspaceGuard,
} from '@jagveerllc/platform/shell';
import {
  StubAuthProvider,
  type TestSettings,
  provideTestApp,
  testConfig,
  testWorkspace,
} from '@jagveerllc/platform/testing';
import { Announcer, ToastService } from '@jagveerllc/platform/ui';

const SOUND = onOff('explore.sound', false);

@Component({ selector: 'app-other', template: '<h1>Other</h1>' })
class Other {}
@Component({
  imports: [SettingSwitch],
  template: `<h1>Explore feed</h1>
    <div class="card">
      <app-setting-switch label="Sound" hint="Of every game." [preference]="sound" />
    </div>`,
})
class Explore {
  protected readonly sound = SOUND;
}

const routes = (): Routes => [
  settingsPages([
    { path: 'connect', title: 'Connect an assistant', component: Other, canActivate: [authGuard] },
    { path: 'settings/api-keys', title: 'API keys', component: Other, canActivate: [authGuard] },
    { path: 'settings/explore', title: 'Explore feed', component: Explore },
    { path: 'settings/exports/:id', title: 'Export', component: Other },
    { path: 'settings/explore/hidden', title: 'Hidden', component: Other, data: { label: null } },
  ]),
  {
    path: 'w/:slug',
    canActivate: [workspaceGuard],
    children: [
      workspaceSettingsPages([
        { path: 'settings/export', title: 'Export', component: Other, data: { needs: 'Admin' } },
        {
          path: 'settings/products',
          title: 'Your products',
          component: Other,
          data: { label: 'Products' },
        },
        {
          path: 'settings/conversations',
          title: 'Conversations',
          component: Other,
          data: { needs: 'Member', kind: 'Team' },
        },
      ]),
    ],
  },
  { path: 'signin', component: Other },
];

async function open(
  url: string,
  {
    role = 'Owner' as WorkspaceRole,
    auth = new StubAuthProvider().signIn(),
    config = {} as TestSettings,
    pages = routes(),
  } = {}
) {
  const { customization } = testConfig(config);
  configureRegion(customization, document);
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth, config }),
      provideRouter(
        instanceRoutes(pages, customization, {
          workspace: true,
          destinations: [],
          features: {},
        })
      ),
    ],
  });
  if (auth.isAuthenticated()) {
    const workspaces = TestBed.inject(Workspaces);
    workspaces.setWorkspaces([
      testWorkspace({ name: 'Ada' }),
      testWorkspace({ name: 'Analytical Engines', slug: 'engines', kind: 'Team', role }),
    ]);
    workspaces.select('engines');
  }
  const harness = await RouterTestingHarness.create(url);
  await harness.fixture.whenStable();
  const root = harness.fixture.nativeElement as HTMLElement;
  return {
    root,
    harness,
    router: TestBed.inject(Router),
    backend: TestBed.inject(HttpTestingController),
    find: <T extends HTMLElement>(id: string) =>
      root.querySelector<T>(`[data-testid="${id}"]`) as T,
    /** Each group of the navigation, with the names of its pages. */
    nav: () =>
      [...root.querySelectorAll('[data-testid="settings-nav"] > div')].map((group) => [
        group.querySelector('p')!.textContent.trim(),
        ...[...group.querySelectorAll('a')].map((link) => link.textContent.trim()),
      ]),
    settle: async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
    },
  };
}

afterEach(() => {
  configureRegion(undefined, document);
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
  vi.restoreAllMocks();
});

it('has every page of the person and of the workspace, in the same order in every app', async () => {
  const { nav, root } = await open('/settings/explore');
  expect(nav()).toEqual([
    ['You', 'General', 'Explore feed', 'API keys', 'Connect an assistant', 'Account', 'Email'],
    [
      'Analytical Engines',
      'General',
      'Products',
      'Conversations',
      'Export',
      'Members',
      'Billing',
      'Usage',
    ],
  ]);
  const current = root.querySelectorAll('[aria-current="page"]');
  expect([...current].map((link) => link.getAttribute('href'))).toEqual(['/settings/explore']);
  expect(root.querySelector('a[href="/w/engines/settings/export"]')).not.toBeNull();
});

it('is arranged by an app whose pages are all in it', async () => {
  const sells = signal(false);
  const { nav, root, find, settle } = await open('/shop', {
    pages: [
      settingsPages(
        [
          { path: 'shop', title: 'Purchases', component: Other, data: { group: 'Shop' } },
          {
            path: 'shop/sales',
            title: 'Sales',
            component: Other,
            data: {
              group: 'Shop',
              shown: () => inject(Workspaces).isOwner() && sells(),
            },
          },
          { path: 'keys', title: 'Keys', component: Other },
          { path: 'profile', title: 'Profile', component: Other, data: { place: 'first' } },
        ],
        { label: 'All pages', workspaceFirst: true }
      ),
      {
        path: 'w/:slug',
        children: [
          workspaceSettingsPages([
            { path: 'last', title: 'Last', component: Other, data: { place: 'last' } },
            { path: 'plans', title: 'Plans', component: Other },
          ]),
        ],
      },
    ],
  });
  expect(nav()).toEqual([
    ['Analytical Engines', 'General', 'Plans', 'Last', 'Members', 'Billing', 'Usage'],
    ['You', 'Profile', 'General', 'Keys', 'Account', 'Email'],
    ['Shop', 'Purchases'],
  ]);
  expect(find('settings-menu').textContent.trim()).toBe('All pages');
  expect(find('settings-nav').getAttribute('aria-label')).toBe('All pages');
  sells.set(true);
  await settle();
  expect(nav()[2]).toEqual(['Shop', 'Purchases', 'Sales']);
  const current = root.querySelectorAll('[aria-current="page"]');
  expect([...current].map((link) => link.getAttribute('href'))).toEqual(['/shop']);
});

it('marks the page that leads to one it does not list', async () => {
  const { root } = await open('/settings/explore/hidden');
  const current = root.querySelectorAll('[aria-current="page"]');
  expect([...current].map((link) => link.getAttribute('href'))).toEqual(['/settings/explore']);
});

it('keeps a page for those who may open it', async () => {
  const { nav, router, root, settle } = await open('/settings', { role: 'Member' });
  expect(nav()[1]).toEqual([
    'Analytical Engines',
    'General',
    'Products',
    'Conversations',
    'Members',
    'Billing',
    'Usage',
  ]);
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  await router.navigateByUrl('/w/engines/settings/export');
  await settle();
  expect(router.url).toBe('/w/engines/settings');
  expect(toast).toHaveBeenCalledWith("Only the workspace's Owners and Admins can open this page.");
  expect(root.querySelector('h1')!.textContent).toBe('Workspace');
});

it('says who may not open a page of the workspace', async () => {
  const { nav, router, settle } = await open('/settings', { role: 'Viewer' });
  expect(nav()[1]).not.toContain('Conversations');
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  await router.navigateByUrl('/w/engines/settings/conversations');
  await settle();
  expect(router.url).toBe('/w/engines/settings');
  expect(toast).toHaveBeenCalledWith("Viewers of the workspace can't open this page.");
});

it('keeps a page for Teams out of a Personal workspace', async () => {
  const { nav, router, settle } = await open('/w/engines/settings/conversations');
  expect(router.url).toBe('/w/engines/settings/conversations');
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  await router.navigateByUrl('/w/ada/settings/conversations');
  await settle();
  expect(router.url).toBe('/w/ada/settings');
  expect(nav()[1]).not.toContain('Conversations');
  expect(toast).not.toHaveBeenCalled();
});

it('leaves out what the instance turned off', async () => {
  const { nav, harness } = await open('/settings', {
    config: { customization: { features: { apiKeys: false, connectors: false } } },
  });
  expect(nav()[0]).toEqual(['You', 'General', 'Explore feed', 'Account', 'Email']);
  await harness.navigateByUrl('/settings/api-keys');
  expect(harness.fixture.nativeElement.textContent).toContain('This page is unavailable');
});

it('is there for visitors of an app that is open to them', async () => {
  const { nav, root, backend, router } = await open('/settings', {
    auth: new StubAuthProvider(),
  });
  expect(nav()).toEqual([['This browser', 'General', 'Explore feed']]);
  expect(root.textContent).toContain('Sign in to have your settings everywhere.');
  backend.verify();
  await router.navigateByUrl('/connect');
  expect(router.url).toContain('/signin');
});

it('opens and closes its navigation on a phone', async () => {
  const { find, router, settle } = await open('/settings');
  const button = find('settings-menu');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  button.click();
  await settle();
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(find('settings-nav').classList).not.toContain('max-lg:hidden');
  await router.navigateByUrl('/settings/explore');
  await settle();
  expect(button.getAttribute('aria-expanded')).toBe('false');
});

it('saves the theme, and says so', async () => {
  const { find, backend, settle } = await open('/settings', {
    config: { customization: { branding: { allowUserTheme: true, theme: 'dark' } } },
  });
  const say = vi.spyOn(TestBed.inject(Announcer), 'announce');
  const select = find<HTMLSelectElement>('setting-theme');
  expect(select.selectedOptions[0].text.trim()).toBe('Dark');
  select.selectedIndex = 1;
  select.dispatchEvent(new Event('change'));
  await settle();
  const put = backend.expectOne({ method: 'PUT', url: '/api/settings/theme' });
  expect(put.request.body).toEqual({ value: 'light' });
  put.flush(null);
  await settle();
  expect(document.documentElement.dataset['theme']).toBe('light');
  expect(say).toHaveBeenCalledWith('Theme: Light. Saved.');
});

it('shows what is kept when a change can’t be saved', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { find, backend, settle } = await open('/settings/explore');
  const box = find<HTMLInputElement>('setting-explore.sound');
  expect([box.checked, box.labels![0].textContent]).toEqual([false, 'Sound']);
  box.click();
  await settle();
  backend
    .expectOne({ method: 'PUT', url: '/api/settings/explore.sound' })
    .flush({ detail: 'Not now.' }, { status: 403, statusText: 'Forbidden' });
  await settle();
  expect(box.checked).toBe(false);
  expect(TestBed.inject(Preferences).value(SOUND)()).toBe(false);
});

it('has the region and the AI model only where there is something to choose', async () => {
  const plain = await open('/settings');
  expect(plain.root.querySelectorAll('select')).toHaveLength(0);
  expect(plain.find('setting-singleKeys')).not.toBeNull();
  TestBed.resetTestingModule();
  const { find, root } = await open('/settings', {
    config: {
      settings: {
        ai: {
          models: [
            { id: 'helium', name: 'Helium', usageMultiplier: 1, default: true },
            { id: 'neon', name: 'Neon', usageMultiplier: 2.5 },
          ],
        },
      },
      customization: {
        instance: { supportedLocales: ['en-US', 'en-GB'], defaultLocale: 'en-US' },
      },
    },
  });
  expect(find<HTMLSelectElement>('setting-language').selectedOptions[0].text.trim()).toBe('en-US');
  expect(root.textContent).toContain('In Example');
  const model = find<HTMLSelectElement>('setting-aiModel');
  expect([...model.options].map((o) => o.text.trim())).toEqual(['Helium', 'Neon (2.5x usage)']);
});

it('says how to put the app on the home screen, also on a computer', async () => {
  document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="/m">');
  try {
    const computer = await open('/settings');
    expect(computer.find('settings-home-screen').textContent).toMatch(
      new RegExp(`Open ${location.host} on your phone`)
    );
    TestBed.resetTestingModule();
    Object.defineProperty(navigator, 'standalone', { value: false, configurable: true });
    const phone = await open('/settings');
    phone.find('settings-home-screen').click();
    expect(TestBed.inject(HomeScreen).explained()).toBe(true);
  } finally {
    document.querySelector('link[rel="manifest"]')!.remove();
    Reflect.deleteProperty(navigator, 'standalone');
  }
});

it('says what Accounts knows about the workspace', async () => {
  const { find } = await open('/w/engines/settings', { role: 'Admin' });
  const details = find('workspace-details').querySelectorAll('dd');
  expect([...details].map((dd) => dd.textContent.trim())).toEqual([
    'Analytical Engines',
    '/w/engines',
    'Team',
    'Admin',
  ]);
  expect(find('manage-workspace').getAttribute('href')).toContain('/members?');
});
