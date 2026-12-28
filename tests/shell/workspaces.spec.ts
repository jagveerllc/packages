import { HttpTestingController } from '@angular/common/http/testing';
import { Component, Injectable, computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouteReuseStrategy, Router, RouterOutlet, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  type Workspace,
  WorkspaceHomePage,
  WorkspaceReuse,
  WorkspaceShell,
  Workspaces,
  keepWorkspace,
  workspaceGuard,
  workspaceHomeGuard,
} from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';

@Component({ template: 'Page' })
class Page {}
@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class Layout {
  constructor() {
    keepWorkspace();
  }
}

const personal = testWorkspace({ name: 'Ada' });
const team = testWorkspace({
  name: 'Acme',
  kind: 'Team',
  role: 'Viewer',
  entitlements: { features: ['ai'], limits: { projects: 3, members: null } },
});

function setup(signedIn = true) {
  const auth = new StubAuthProvider();
  if (signedIn) auth.signIn();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth, api: { workspaces: () => TestBed.inject(Workspaces) } }),
      provideRouter([
        {
          path: '',
          component: Layout,
          children: [
            {
              path: '',
              pathMatch: 'full',
              canActivate: [workspaceHomeGuard],
              component: WorkspaceHomePage,
            },
            {
              path: 'w/:slug',
              component: WorkspaceShell,
              canActivate: [workspaceGuard],
              children: [{ path: '', component: Page }],
            },
            { path: 'settings', component: Page },
          ],
        },
        { path: 'signin', component: Page },
      ]),
      { provide: RouteReuseStrategy, useClass: WorkspaceReuse },
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = TestBed.inject(HttpTestingController);
  const workspaces = TestBed.inject(Workspaces);
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  return {
    auth,
    workspaces,
    backend,
    settle,
    router: TestBed.inject(Router),
    list: () => backend.expectOne('/api/workspaces'),
    address: (slug: string) => backend.expectOne(`/api/workspaces/${slug}/address`),
    unknownAddress: (slug: string) =>
      backend
        .expectOne(`/api/workspaces/${slug}/address`)
        .flush({ type: 'not-found' }, { status: 404, statusText: 'Not Found' }),
    refuse: (type: string, status = 403) =>
      backend.expectOne('/api/workspaces').flush({ type }, { status, statusText: 'Error' }),
  };
}

describe('Workspaces', () => {
  beforeEach(() => localStorage.clear());

  it('answers what the role allows and the plan includes', () => {
    const { workspaces } = setup();
    expect(workspaces.canEdit()).toBe(false);
    expect(workspaces.limit('projects')).toBe(0);
    workspaces.setWorkspaces([personal, team]);
    workspaces.select('acme');
    expect(workspaces.role()).toBe('Viewer');
    expect([workspaces.canEdit(), workspaces.canManage(), workspaces.isOwner()]).toEqual([
      false,
      false,
      false,
    ]);
    expect(workspaces.hasFeature('ai')).toBe(true);
    expect(workspaces.hasFeature('cloud')).toBe(false);
    expect(workspaces.limit('projects')).toBe(3);
    expect(workspaces.limit('members')).toBeNull();
    // What the plan doesn't name isn't allowed.
    expect(workspaces.limit('storage')).toBe(0);
    workspaces.select('ada');
    expect([workspaces.canEdit(), workspaces.canManage(), workspaces.isOwner()]).toEqual([
      true,
      true,
      true,
    ]);
    expect(workspaces.byId(team.id)?.name).toBe('Acme');
    expect(workspaces.select('unknown')).toBe(false);
    expect(workspaces.current()?.slug).toBe('ada');
  });

  it('has no feature of a plan without this app', () => {
    const { workspaces } = setup();
    workspaces.setWorkspaces([
      { ...team, entitlements: { ...team.entitlements, included: false } },
    ]);
    workspaces.selectHome();
    expect(workspaces.included()).toBe(false);
    expect(workspaces.hasFeature('ai')).toBe(false);
  });

  it('asks the server once, and again after a failure', async () => {
    const { workspaces, list, refuse } = setup();
    const first = workspaces.ensureLoaded();
    const second = workspaces.ensureLoaded();
    list().flush([personal]);
    await Promise.all([first, second]);
    await workspaces.ensureLoaded();
    expect(workspaces.status()).toBe('ready');
    const failed = workspaces.reload();
    refuse('admission-pending');
    await failed;
    expect(workspaces.status()).toBe('error');
    expect(workspaces.admission()?.title).toBeTruthy();
    const again = workspaces.ensureLoaded();
    list().flush([personal]);
    await again;
    expect(workspaces.status()).toBe('ready');
    expect(workspaces.admission()).toBeNull();
  });

  it("never shows another person's workspaces, nor an answer that was meant for them", async () => {
    const { auth, workspaces, list } = setup();
    workspaces.setWorkspaces([personal]);
    workspaces.select('ada');
    auth.signIn({ sub: 'user-2' });
    expect(workspaces.workspaces()).toEqual([]);
    expect(workspaces.current()).toBeNull();
    expect(workspaces.status()).toBe('idle');
    const loading = workspaces.ensureLoaded();
    const request = list();
    auth.signIn({ sub: 'user-3' });
    request.flush([team]);
    await loading;
    expect(workspaces.workspaces()).toEqual([]);
  });

  it('remembers the last workspace per person', () => {
    const { auth, workspaces } = setup();
    workspaces.setWorkspaces([personal, team]);
    expect(workspaces.homeSlug()).toBe('ada');
    workspaces.select('acme');
    workspaces.clear();
    workspaces.setWorkspaces([personal, team]);
    expect(workspaces.homeSlug()).toBe('acme');
    auth.signIn({ sub: 'user-2' });
    workspaces.setWorkspaces([team, personal]);
    expect(workspaces.homeSlug()).toBe('ada');
  });

  it('links to the account center with the workspace and the way back', () => {
    const { workspaces } = setup();
    workspaces.setWorkspaces([team]);
    workspaces.selectHome();
    const here = location.href;
    history.replaceState(null, '', '?tab=2#key-of-a-private-link');
    const link = new URL(workspaces.accountUrl('billing')!);
    history.replaceState(null, '', here);
    expect(link.origin + link.pathname).toBe('https://account.example.com/billing');
    expect(Object.fromEntries(link.searchParams)).toEqual({
      product: 'example',
      return: new URL('?tab=2', here).href,
      workspace: 'acme-external',
    });
    expect(workspaces.accountLink('not an address')).toBeNull();
    expect(workspaces.accountLink('javascript:alert(1)')).toBeNull();
  });

  it('waits for the workspaces of a new account', async () => {
    const { auth, workspaces, backend, refuse, settle } = setup();
    const refresh = vi.spyOn(auth, 'refreshToken');
    const loading = workspaces.ensureLoaded();
    refuse('account-not-ready');
    await loading;
    expect(workspaces.status()).toBe('not-ready');
    const waiting = workspaces.waitUntilReady(1, 5000);
    await vi.waitFor(() => refuse('account-not-ready'));
    await settle();
    await vi.waitFor(() => backend.expectOne('/api/workspaces').flush([personal]));
    expect(await waiting).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('keeps waiting while other requests of a new account are refused', async () => {
    const { workspaces, backend } = setup();
    const loading = workspaces.ensureLoaded();
    // A request of the page around it is answered first, then one more at each step.
    workspaces.markNotReady();
    backend
      .expectOne('/api/workspaces')
      .flush({ type: 'account-not-ready' }, { status: 403, statusText: 'Forbidden' });
    await loading;
    expect(workspaces.status()).toBe('not-ready');
    const waiting = workspaces.waitUntilReady(1, 5000);
    workspaces.markNotReady();
    await vi.waitFor(() => {
      const list = backend.expectOne('/api/workspaces');
      workspaces.markNotReady();
      list.flush([personal]);
    });
    expect(await waiting).toBe(true);
    expect(workspaces.workspaces()).toEqual([personal]);
  });

  it('stops waiting when the person leaves the page', async () => {
    const { workspaces, router, backend } = setup();
    workspaces.markNotReady();
    const waiting = workspaces.waitUntilReady(20, 5000);
    await router.navigateByUrl('/signin');
    expect(await waiting).toBe(false);
    backend.expectNone('/api/workspaces');
  });

  it('can be extended with questions only one app asks', () => {
    interface Studio extends Workspace {
      publishing: boolean;
    }
    @Injectable({ providedIn: 'root' })
    class StudioWorkspaces extends Workspaces<Studio> {
      override readonly home = '/studio';
      readonly canPublish = computed(() => this.canEdit() && !!this.current()?.publishing);
    }
    setup();
    const workspaces = TestBed.inject(StudioWorkspaces);
    workspaces.setWorkspaces([testWorkspace<Studio>({ publishing: true })]);
    workspaces.selectHome();
    expect(workspaces.canPublish()).toBe(true);
  });
});

describe('opening a workspace', () => {
  beforeEach(() => localStorage.clear());

  async function open(url: string, app: ReturnType<typeof setup>, ...lists: Workspace[][]) {
    const opened = RouterTestingHarness.create(url);
    for (const list of lists) await vi.waitFor(() => app.list().flush(list));
    return opened;
  }

  it('signs a visitor in first', async () => {
    const app = setup(false);
    await open('/w/acme?tab=1', app);
    expect(app.router.url).toBe('/signin?returnUrl=%2Fw%2Facme%3Ftab%3D1');
    app.backend.expectNone('/api/workspaces');
  });

  it('goes from the start to the last workspace', async () => {
    const app = setup();
    await open('/', app, [personal, team]);
    expect(app.router.url).toBe('/w/ada');
    expect(app.workspaces.current()?.slug).toBe('ada');
  });

  it('waits for a new account, then opens the page that was asked for', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
    try {
      const app = setup();
      const opened = RouterTestingHarness.create('/settings?invitation=1');
      await opened;
      await vi.waitFor(() => app.refuse('account-not-ready', 409));
      await TestBed.inject(Router).navigateByUrl('/?returnUrl=%2Fsettings%3Finvitation%3D1');
      await vi.waitFor(() => app.list().flush([personal]), { timeout: 5000 });
      await vi.waitFor(() => expect(app.router.url).toBe('/settings?invitation=1'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('comes back to the workspace that was asked for once there is a list', async () => {
    const app = setup();
    const opened = RouterTestingHarness.create('/w/acme?tab=1');
    // The page, the start page's guard and the start page ask.
    for (let i = 0; i < 3; i++) await vi.waitFor(() => app.refuse('forbidden'));
    const page = (await opened).fixture.nativeElement as HTMLElement;
    expect(app.router.url).toBe('/?returnUrl=%2Fw%2Facme%3Ftab%3D1');
    await vi.waitFor(() => page.querySelector('button')!.click());
    await vi.waitFor(() => app.list().flush([personal, team]));
    await vi.waitFor(() => expect(app.router.url).toBe('/w/acme?tab=1'));
  });

  it('never sends the start page back to itself, nor to another site', async () => {
    const app = setup();
    app.workspaces.setWorkspaces([personal, team]);
    for (const url of ['/', '/?returnUrl=%2F', 'https://elsewhere.example/', '//x.example', null])
      expect(app.workspaces.destination(url)).toBe('/w/ada');
    expect(app.workspaces.destination('/w/acme/new?a=1')).toBe('/w/acme/new?a=1');
    app.workspaces.setWorkspaces([]);
    expect(app.workspaces.destination('/')).toBeNull();
  });

  it('follows a workspace to its new address, on the same page', async () => {
    const app = setup();
    const opened = RouterTestingHarness.create('/w/old-name?tab=1');
    await vi.waitFor(() => app.list().flush([personal]));
    await vi.waitFor(() => app.address('old-name').flush({ slug: 'acme' }));
    await vi.waitFor(() => app.list().flush([personal, team]));
    await opened;
    expect(app.router.url).toBe('/w/acme?tab=1');
    expect(TestBed.inject(ToastService).toasts()).toEqual([]);
  });

  it('looks again for a team the person has just joined', async () => {
    const app = setup();
    const opened = RouterTestingHarness.create('/w/acme');
    await vi.waitFor(() => app.list().flush([personal]));
    await vi.waitFor(() => app.unknownAddress('acme'));
    await vi.waitFor(() => app.list().flush([personal, team]));
    await opened;
    expect(app.router.url).toBe('/w/acme');
  });

  it("says so when it isn't theirs, and opens their own", async () => {
    const app = setup();
    const opened = RouterTestingHarness.create('/w/other');
    await vi.waitFor(() => app.list().flush([personal]));
    await vi.waitFor(() => app.unknownAddress('other'));
    await vi.waitFor(() => app.list().flush([personal]));
    await opened;
    expect(app.router.url).toBe('/w/ada');
    expect(TestBed.inject(ToastService).toasts()[0].message).toContain('not a member of it');
  });

  it("says that the plan doesn't include this app", async () => {
    const app = setup();
    const harness = await open('/w/acme', app, [
      { ...team, entitlements: { ...team.entitlements, included: false } },
    ]);
    const page = harness.fixture.nativeElement as HTMLElement;
    expect(page.querySelector('[data-testid="not-included"]')?.textContent).toContain(
      "The plan of Acme doesn't have Example"
    );
    expect(page.querySelector('a')!.getAttribute('href')).toContain('workspace=acme-external');
  });

  it('builds its pages anew for another workspace, and only then', async () => {
    const app = setup();
    const harness = await open('/w/acme', app, [personal, team]);
    const first = harness.fixture.nativeElement.querySelector('app-workspace-shell');
    await harness.navigateByUrl('/w/acme?tab=2');
    expect(harness.fixture.nativeElement.querySelector('app-workspace-shell')).toBe(first);
    await harness.navigateByUrl('/w/ada');
    expect(harness.fixture.nativeElement.querySelector('app-workspace-shell')).not.toBe(first);
  });

  it('keeps a workspace current on a page that belongs to none', async () => {
    const app = setup();
    await open('/settings', app, [personal, team]);
    await vi.waitFor(() => expect(app.workspaces.current()?.slug).toBe('ada'));
    expect(app.router.url).toBe('/settings');
  });
});
