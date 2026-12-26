import { HttpClient } from '@angular/common/http';
import { Component, Injectable, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, type Routes } from '@angular/router';
import { AUTH_PROVIDER, authGuard } from '@jagveerllc/platform/auth';
import { PageTitle, Workspaces } from '@jagveerllc/platform/shell';
import { AppRoot, appConfig, startApp } from '@jagveerllc/platform/start';
import { StubAuthProvider, testConfig } from '@jagveerllc/platform/testing';
import { Announcer, ToastService } from '@jagveerllc/platform/ui';

@Component({ template: '<main id="main-content" tabindex="-1">Page</main>' })
class Page {}
@Component({ template: '<main id="main-content" tabindex="-1"><input id="search" /></main>' })
class Search {
  constructor() {
    setTimeout(() => document.getElementById('search')?.focus());
  }
}
@Component({
  selector: 'app-test-report',
  template: '<main id="main-content" tabindex="-1">Report</main>',
})
class Report {
  constructor() {
    inject(PageTitle).set('Annual report');
  }
}
@Injectable({ providedIn: 'root' })
class StudioWorkspaces extends Workspaces {
  override readonly home = '/studio';
}

const MISSING = 'Failed to fetch dynamically imported module: https://app.example/chunk-1.js';
const routes: Routes = [
  { path: '', pathMatch: 'full', title: 'Explore', component: Page },
  { path: 'search', title: 'Search', component: Search },
  { path: 'report', component: Report },
  { path: 'settings', title: 'Settings', canActivate: [authGuard], component: Page },
  { path: 'signin', title: 'Sign in', component: Page },
  { path: 'gone', loadComponent: () => Promise.reject(new TypeError(MISSING)) },
  { path: 'broken', loadComponent: () => Promise.reject(new Error('Oops')) },
];
const pages = { workspace: false, destinations: ['search'], features: { settings: 'settings' } };

async function open(customization = {}) {
  const auth = new StubAuthProvider();
  const init = vi.spyOn(auth, 'init');
  TestBed.configureTestingModule({
    providers: appConfig(testConfig({ customization }), {
      routes,
      pages,
      workspaces: StudioWorkspaces,
      providers: [{ provide: AUTH_PROVIDER, useValue: auth }],
    }).providers,
  });
  const fixture = TestBed.createComponent(AppRoot);
  document.body.append(fixture.nativeElement);
  const router = TestBed.inject(Router);
  const go = async (url: string) => {
    await router.navigateByUrl(url);
    await fixture.whenStable();
  };
  await go('/');
  return { init, router, go, fixture, title: () => TestBed.inject(Title).getTitle() };
}

describe('an app started with startApp', () => {
  it('restores the session, and has one workspace service whatever its name', async () => {
    const { init } = await open();
    expect(init).toHaveBeenCalled();
    expect(TestBed.inject(Workspaces)).toBe(TestBed.inject(StudioWorkspaces));
    expect(TestBed.inject(HttpClient)).toBeTruthy();
  });

  it('names each page, and announces it once', async () => {
    const { go, title } = await open();
    const announce = vi.spyOn(TestBed.inject(Announcer), 'announce');
    expect(title()).toBe('Explore · Example');
    await go('/search');
    expect(title()).toBe('Search · Example');
    await go('/search?q=late');
    await go('/report');
    expect(title()).toBe('Annual report · Example');
    TestBed.inject(PageTitle).set('Annual report 2');
    expect(title()).toBe('Annual report 2 · Example');
    TestBed.inject(PageTitle).set('');
    expect(title()).toBe('Example');
    const said = announce.mock.calls.map(([text]) => text);
    expect(said[0]).toBe('Search · Example');
    expect(said).not.toContain('Annual report 2 · Example');
  });

  it('moves the keyboard to a new page, but not from where a page or a filter put it', async () => {
    const { go } = await open();
    const focused = () => document.activeElement?.id;
    expect(focused()).toBe('');
    await go('/report');
    expect(focused()).toBe('main-content');
    await go('/search');
    await vi.waitFor(() => expect(focused()).toBe('search'));
    await go('/search?q=1');
    expect(focused()).toBe('search');
  });

  it("follows the instance's settings for its pages", async () => {
    const { go, fixture, router } = await open({
      features: { settings: false },
      navigation: { landingPage: 'search' },
    });
    await go('/settings');
    expect(router.url).toBe('/settings');
    expect(fixture.nativeElement.textContent).toContain('This page is unavailable');
  });

  describe('when a file is gone since a new version is there', () => {
    /** Stands in for `new-version.js`, which this test page doesn't load. */
    async function meet(url: string, { online = true, loads = true } = {}) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: online }));
      const asked: string[] = [];
      const answer = (event: Event) => {
        asked.push((event as CustomEvent<string>).detail);
        if (loads) event.preventDefault();
      };
      window.addEventListener('app-file-missing', answer);
      const { go } = await open();
      await expect(go(url)).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve));
      window.removeEventListener('app-file-missing', answer);
      vi.unstubAllGlobals();
      return { asked, said: TestBed.inject(ToastService).toasts().length };
    }

    it('opens the page from the new version', async () => {
      const address = new URL('/gone?q=1', document.baseURI).href;
      expect(await meet('/gone?q=1')).toEqual({ asked: [address], said: 0 });
    });

    it('stays where it is, and says so, offline or after the last try', async () => {
      expect(await meet('/gone', { online: false })).toEqual({ asked: [], said: 1 });
      TestBed.resetTestingModule();
      expect(await meet('/gone', { loads: false })).toMatchObject({ said: 1 });
    });

    it('leaves other errors alone', async () => {
      expect(await meet('/broken')).toEqual({ asked: [], said: 0 });
    });

    it('does the same for the files that the app starts with', async () => {
      const config = { ok: true, status: 200, json: async () => testConfig() };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(config));
      const answer = vi.fn((event: Event) => event.preventDefault());
      window.addEventListener('app-file-missing', answer, { once: true });
      await startApp(() => Promise.reject(new TypeError(MISSING)));
      expect(answer).toHaveBeenCalled();
      await expect(startApp(() => Promise.reject(new TypeError(MISSING)))).rejects.toThrow(MISSING);
      vi.unstubAllGlobals();
    });
  });

  it('says so on the page when the server cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    const root = document.createElement('app-root');
    document.body.replaceChildren(root);
    const options = vi.fn();
    await startApp(options);
    expect(options).not.toHaveBeenCalled();
    expect(root.textContent).toContain('503');
    vi.unstubAllGlobals();
  });
});
