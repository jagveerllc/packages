import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { Component, input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '@jagveerllc/platform/auth';
import { type Profile, ProfileHeader, ProfileName } from '@jagveerllc/platform/profiles';
import { Workspaces } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { ConfirmService, ToastService } from '@jagveerllc/platform/ui';

@Component({
  imports: [ProfileHeader],
  template: `<app-profile-header #header [handle]="handle()"
      ><button type="button">Mute</button></app-profile-header
    >
    <p id="work">{{ header.profile()?.id }}</p>`,
})
class Page {
  readonly handle = input.required<string>();
}

const ADA: Profile = {
  id: 'ws_ada',
  kind: 'person',
  handle: 'ada',
  name: 'Ada Lovelace',
  picture: null,
  bio: '<b>Hi</b>',
  links: ['https://www.ada.example/'],
  team: null,
  followers: 1,
  following: 0,
  youFollow: false,
  hidden: false,
  editUrl: null,
};
const LAB: Profile = {
  ...ADA,
  id: 'ws_lab',
  kind: 'team',
  handle: 'lab',
  name: 'The Lab',
  editUrl: 'https://account.example.com/profiles/ws_lab?product=example',
};

async function open(
  answer: Partial<Profile> | number = {},
  { url = '/u/ada', visitor = false } = {}
) {
  const auth = new StubAuthProvider();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({ auth: visitor ? auth : auth.signIn() }),
      provideRouter([{ path: 'u/:handle', component: Page }], withComponentInputBinding()),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const harness = await RouterTestingHarness.create();
  document.body.append(harness.fixture.nativeElement);
  const backend = TestBed.inject(HttpTestingController);
  const el = harness.fixture.nativeElement as HTMLElement;
  const settle = async () => {
    harness.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  const reply = async (request: TestRequest, body: Partial<Profile> | number | null) => {
    if (typeof body === 'number') request.flush(null, { status: body, statusText: 'Failed' });
    else if (body === null) request.flush(null, { status: 204, statusText: 'No Content' });
    else request.flush({ ...ADA, ...body });
    await settle();
  };
  const app = {
    el,
    backend,
    settle,
    reply,
    harness,
    /** With a space between elements. */
    text: () => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const parts: string[] = [];
      while (walker.nextNode()) parts.push(walker.currentNode.textContent!.trim());
      return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ');
    },
    button: (name: string) =>
      [...el.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(name)),
    press: async (name: string) => {
      app.button(name)!.click();
      await settle();
    },
  };
  void harness.navigateByUrl(url);
  await settle();
  await reply(
    backend.expectOne((r) => r.url.startsWith('/api/profiles/')),
    answer
  );
  return app;
}

describe('ProfileHeader', () => {
  it('shows who it is, names the page, and gives the profile to the page', async () => {
    const app = await open();
    expect(app.text()).toContain('Ada Lovelace @ada <b>Hi</b> ada.example 1 follower 0 following');
    expect(TestBed.inject(Title).getTitle()).toBe('Ada Lovelace (@ada) · Example');
    expect(app.el.querySelector('#work')?.textContent).toBe('ws_ada');
    expect(app.el.querySelector('a[target=_blank]')?.getAttribute('rel')).toContain('ugc');
    expect(app.button('Mute')).toBeTruthy();
    expect(app.text()).not.toContain('Edit profile');
  });

  it('leads an old handle to the new address', async () => {
    const app = await open({}, { url: '/u/ada-l?tab=liked' });
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/u/ada?tab=liked'));
    await app.settle();
    await app.reply(app.backend.expectOne('/api/profiles/ada'), {});
    expect(app.text()).toContain('Ada Lovelace');
  });

  it('says that there is nobody only for a 404', async () => {
    expect((await open(404)).text()).toContain('There is no @ada here');
    TestBed.resetTestingModule();
    const app = await open(400);
    expect(app.text()).toContain('Could not load this profile.');
    await app.press('Try again');
    await app.reply(app.backend.expectOne('/api/profiles/ada'), {});
    expect(app.text()).toContain('Ada Lovelace');
  });

  it('follows and unfollows', async () => {
    const app = await open();
    await app.press('Follow');
    await app.press('Follow');
    const request = app.backend.expectOne('/api/profiles/ada/follow');
    expect(request.request.method).toBe('PUT');
    await app.reply(request, null);
    expect(app.text()).toContain('2 followers');
    await app.press('Unfollow');
    const undo = app.backend.expectOne('/api/profiles/ada/follow');
    expect(undo.request.method).toBe('DELETE');
    await app.reply(undo, 500);
    expect(app.button('Unfollow')).toBeTruthy();
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });

  it('offers the page where they choose a handle when they need one', async () => {
    const app = await open();
    await app.press('Follow');
    app.backend.expectOne('/api/profiles/ada/follow').flush(
      {
        code: 'handle-needed',
        detail: 'Choose a handle first.',
        links: { welcome: 'https://account.example.com/welcome' },
      },
      { status: 409, statusText: 'Conflict' }
    );
    await app.settle();
    expect(TestBed.inject(ToastService).toasts()).toMatchObject([
      { message: 'Choose a handle first.', links: [{ label: 'Choose a handle' }] },
    ]);
  });

  it('asks a visitor to sign in, and offers them nothing else', async () => {
    const app = await open({}, { visitor: true });
    const login = vi.spyOn(TestBed.inject(AuthService), 'login').mockResolvedValue();
    expect(app.button('Block')).toBeUndefined();
    expect(app.button('Report')).toBeUndefined();
    await app.press('Follow');
    expect(login).toHaveBeenCalled();
    app.backend.expectNone('/api/profiles/ada/follow');
  });

  it('blocks after asking, and takes it back', async () => {
    const app = await open();
    const ask = vi.spyOn(TestBed.inject(ConfirmService), 'ask').mockResolvedValue(false);
    await app.press('Block');
    app.backend.expectNone('/api/profiles/ada/block');
    ask.mockResolvedValue(true);
    await app.press('Block');
    await app.reply(app.backend.expectOne('/api/profiles/ada/block'), null);
    expect(app.text()).toContain('You blocked @ada');
    expect(app.el.querySelector('#work')?.textContent).toBe('');
    expect(document.activeElement?.tagName).toBe('H1');

    await app.press('Unblock');
    const undo = app.backend.expectOne('/api/profiles/ada/block');
    expect(undo.request.method).toBe('DELETE');
    await app.reply(undo, null);
    await app.reply(app.backend.expectOne('/api/profiles/ada'), {});
    expect(app.button('Follow')).toBeTruthy();
  });

  it('lets people edit their own, and a Team only its Owners and Admins', async () => {
    const app = await open({ editUrl: 'https://account.example.com/profiles/ws_ada' });
    const edit = () => app.el.querySelector<HTMLAnchorElement>('a.btn')?.href;
    expect(edit()).toContain('https://account.example.com/profiles/ws_ada?product=example&return=');
    for (const name of ['Follow', 'Block', 'Report']) expect(app.button(name)).toBeUndefined();

    void app.harness.navigateByUrl('/u/lab');
    await app.settle();
    await app.reply(app.backend.expectOne('/api/profiles/lab'), LAB);
    const workspaces = TestBed.inject(Workspaces);
    const team = (role: 'Admin' | 'Member') =>
      workspaces.setWorkspaces([testWorkspace({ externalId: 'ws_lab', kind: 'Team', role })]);
    team('Member');
    await app.settle();
    expect(edit()).toBeUndefined();
    expect(app.button('Follow')).toBeTruthy();
    expect(app.button('Report')).toBeUndefined();
    team('Admin');
    await app.settle();
    expect(edit()).toContain('/profiles/ws_lab');
  });

  it('lists the followers', async () => {
    const app = await open();
    await app.press('1 follower');
    app.backend
      .expectOne('/api/profiles/ada/followers')
      .flush({ items: [{ ...LAB, name: null }], nextCursor: null });
    await app.settle();
    const dialog = app.el.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('Followers of @ada');
    dialog.querySelector<HTMLAnchorElement>('a[href="/u/lab"]')!.click();
    await app.settle();
    expect(app.el.querySelector('[role=dialog]')).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/u/lab');
  });

  it('reports the profile, or the agent', async () => {
    const app = await open({ kind: 'agent', team: LAB });
    expect(app.text()).toContain('@ada Agent of T The Lab');
    await app.press('Report');
    app.el.querySelector<HTMLInputElement>('[value=spam]')!.click();
    app.el.querySelector<HTMLButtonElement>('[type=submit]')!.click();
    expect(app.backend.expectOne('/api/reports').request.body).toMatchObject({
      kind: 'agent',
      id: 'ws_ada',
    });
  });
});

describe('ProfileName', () => {
  it('links to the page, says that an agent is one, and shows who has no handle yet', async () => {
    TestBed.configureTestingModule({ providers: [provideTestApp()] });
    const fixture = TestBed.createComponent(ProfileName);
    const show = async (profile: Partial<Profile>) => {
      fixture.componentRef.setInput('profile', { ...ADA, ...profile });
      await fixture.whenStable();
      return fixture.nativeElement as HTMLElement;
    };
    expect((await show({})).textContent).toMatch(/Ada Lovelace\s+@ada\s*$/);
    expect((await show({})).querySelector('a')?.getAttribute('href')).toBe('/u/ada');
    expect((await show({ name: null })).textContent).toMatch(/A\s*@ada\s*$/);
    expect((await show({ kind: 'agent', picture: 'p/1' })).textContent).toContain('Agent');
    expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe(
      '/api/pictures/p%2F1'
    );
    const nobody = await show({ handle: null, name: null });
    expect(nobody.textContent).toContain('No handle yet');
    expect(nobody.querySelector('a')).toBeNull();
  });
});
