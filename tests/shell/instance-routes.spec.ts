import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { instanceRoutes } from '@jagveerllc/platform/shell';
import { parseCustomization } from '@jagveerllc/platform/config';

@Component({ standalone: true, imports: [RouterOutlet], template: '<router-outlet />' })
class Layout {}
@Component({ selector: 'app-route-test-page', standalone: true, template: 'Page' })
class Page {}

describe('instance routing', () => {
  function setup(landingPage = 'search', hidden: string[] = [], wrapped = false) {
    const guard = vi.fn(() => true);
    const pages: Routes = [
      { path: 'search', component: Page },
      { path: 'chat', component: Page },
    ];
    const routes: Routes = [
      {
        path: 'w/:slug',
        component: Layout,
        canActivate: [guard],
        children: [
          { path: '', pathMatch: 'full', component: Page },
          ...(wrapped ? [{ path: '', component: Layout, children: pages }] : pages),
        ],
      },
      { path: 'connect', component: Page },
      { path: 'settings/api-keys', component: Page },
    ];
    const configuration = parseCustomization({
      version: 1,
      instance: { id: 'research', productId: 'arxtic' },
      navigation: { landingPage, hidden },
      features: { chat: false, connectors: false, apiKeys: false },
    });
    const configured = instanceRoutes(routes, configuration, {
      workspace: true,
      destinations: ['search', 'chat'],
      features: { chat: 'chat' },
    });
    expect(routes[0].children?.length).toBe(wrapped ? 2 : 3);
    TestBed.configureTestingModule({ providers: [provideRouter(configured)] });
    return { router: TestBed.inject(Router), guard };
  }

  it('keeps the workspace scope, admission guard and incoming deep links', async () => {
    const { router, guard } = setup();
    const harness = await RouterTestingHarness.create('/w/poetry');
    expect(router.url).toBe('/w/poetry/search');
    expect(guard).toHaveBeenCalled();
    await harness.navigateByUrl('/w/arts?topic=detail');
    expect(router.url).toBe('/w/arts?topic=detail');
  });

  it('finds the landing page inside a layout route', async () => {
    const { router } = setup('search', [], true);
    await RouterTestingHarness.create('/w/poetry');
    expect(router.url).toBe('/w/poetry/search');
  });

  it.each(['chat', 'https://external.example', 'members', 'search'])(
    'does not redirect to an unavailable destination (%s)',
    async (landing) => {
      const { router } = setup(landing, ['search']);
      await RouterTestingHarness.create('/w/poetry');
      expect(router.url).toBe('/w/poetry');
    }
  );

  it('closes stale links to disabled actions', async () => {
    setup();
    const harness = await RouterTestingHarness.create('/connect');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
    await harness.navigateByUrl('/connect/setup/mobile');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
    await harness.navigateByUrl('/settings/api-keys');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
    await harness.navigateByUrl('/settings/api-keys/new');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
    await harness.navigateByUrl('/w/arts/chat/archived');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
    await harness.navigateByUrl('/w/arts/chat');
    expect(harness.routeNativeElement?.textContent).toContain('unavailable');
  });
});
