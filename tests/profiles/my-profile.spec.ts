import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { MyProfile, provideProfiles } from '@jagveerllc/platform/profiles';
import { UserMenu, Workspaces } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';

@Component({ template: '' })
class Page {}

const ADA = { id: 'ws_ada', kind: 'person', handle: 'ada', name: null, picture: 'pic_1' };

async function setup() {
  const auth = new StubAuthProvider();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth }),
      provideRouter([{ path: '**', component: Page }]),
      provideProfiles(),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const mine = TestBed.inject(MyProfile);
  const leave = vi
    .spyOn(mine as unknown as { leave(url: string): void }, 'leave')
    .mockReturnValue(undefined);
  const backend = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  return {
    auth,
    mine,
    leave,
    router,
    asked: () => {
      TestBed.tick();
      return backend.match('/api/profiles/me');
    },
    ready: () => TestBed.inject(Workspaces).setWorkspaces([testWorkspace()]),
  };
}

describe('provideProfiles', () => {
  it('asks once who is signed in, when their workspaces are known', async () => {
    const app = await setup();
    expect(app.asked()).toHaveLength(0);
    app.auth.signIn();
    expect(app.asked()).toHaveLength(0);
    app.ready();
    const [request] = app.asked();
    request.flush({ needsHandle: false, profile: ADA });
    expect(app.mine.profile()).toEqual(ADA);
    await app.router.navigateByUrl('/w/ada');
    expect(app.asked()).toHaveLength(0);

    app.auth.signIn({ sub: 'user-2' });
    expect(app.mine.profile()).toBeNull();
  });

  it('sends someone without a handle to choose one, and back to the page they were opening', async () => {
    const app = await setup();
    app.auth.signIn();
    app.ready();
    app.asked()[0].flush({ needsHandle: true, profile: { ...ADA, handle: null } });
    const url = new URL(app.leave.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://account.example.com/welcome');
    expect(url.searchParams.get('return')).toBe(location.href);
    expect(app.mine.profile()).toBeNull();
  });

  it('stays in the app when there is no answer, and asks again on the next page', async () => {
    const app = await setup();
    app.auth.signIn();
    app.ready();
    app.asked()[0].flush(null, { status: 404, statusText: 'Not Found' });
    expect(app.asked()).toHaveLength(0);
    await app.router.navigateByUrl('/w/ada');
    expect(app.asked()).toHaveLength(1);
    expect(app.leave).not.toHaveBeenCalled();
  });

  it('asks again on the next page when the server does not know the person yet', async () => {
    const app = await setup();
    app.auth.signIn();
    app.ready();
    app.asked()[0].flush({ needsHandle: false, profile: null });
    expect(app.asked()).toHaveLength(0);
    await app.router.navigateByUrl('/w/ada');
    app.asked()[0].flush({ needsHandle: false, profile: ADA });
    expect(app.mine.profile()).toEqual(ADA);
  });

  it('puts the person into the menu', async () => {
    const app = await setup();
    app.auth.signIn();
    app.ready();
    const fixture = TestBed.createComponent(UserMenu);
    fixture.componentRef.setInput('open', true);
    const menu = fixture.nativeElement as HTMLElement;
    app.asked()[0].flush({ needsHandle: false, profile: ADA });
    await fixture.whenStable();
    expect(menu.querySelector('button')?.textContent).toContain('@ada');
    expect(menu.querySelector('img')?.getAttribute('src')).toBe('/api/pictures/pic_1');
    expect(menu.querySelector('[data-testid=user-menu-profile]')?.getAttribute('href')).toBe(
      '/u/ada'
    );
  });
});
