import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  NotificationSettings,
  Notifications,
  NotificationsPage,
} from '@jagveerllc/platform/notifications';
import { settingsPages } from '@jagveerllc/platform/settings';
import {
  StubAuthProvider,
  provideStubAuth,
  provideTestApi,
  provideTestConfig,
} from '@jagveerllc/platform/testing';
import { Announcer } from '@jagveerllc/platform/ui';
import wire from '../../contracts/notifications-v1.json';

@Component({ selector: 'app-elsewhere', template: '' })
class Elsewhere {}

const unread = { ...wire.list.items[0], readAt: null };
// Not a status that the API client tries again.
const refused = { status: 403, statusText: 'Forbidden' };

function setup(auth = new StubAuthProvider().signIn(), choices = true) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          {
            path: 'notifications',
            component: NotificationsPage,
            data: {
              emptyText: 'Replies and mentions will be here.',
              filters: [{ id: 'mentions', label: 'Mentions', kinds: ['mention', 'reply'] }],
            },
          },
          settingsPages([
            {
              path: 'settings/notifications',
              title: 'Notifications',
              component: NotificationSettings,
              data: { choices },
            },
          ]),
          { path: '**', component: Elsewhere },
        ],
        withComponentInputBinding()
      ),
      provideTestConfig({
        account: { email: 'https://account.example.com/account/email' },
      }),
      provideStubAuth(auth),
      provideTestApi(),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  return { auth, backend: TestBed.inject(HttpTestingController) };
}

/** A list's answer goes through a few promises before it is on the page. */
async function settled(harness: RouterTestingHarness) {
  await new Promise((resolve) => setTimeout(resolve));
  await harness.fixture.whenStable();
}

/** The page once it shows this list. */
async function open(list: object = wire.list, address = '/notifications') {
  const { backend } = setup();
  const harness = await RouterTestingHarness.create(address);
  const el = harness.routeNativeElement!;
  const get = <T extends HTMLElement>(id: string) =>
    el.querySelector<T>(`[data-testid="${id}"]`) as T;
  const lists = () => backend.match((request) => request.url === '/api/notifications');
  const settle = () => settled(harness);
  const answer = async (request: TestRequest, body: object | null, options = {}) => {
    request.flush(body, options);
    await settle();
  };
  const [first] = lists();
  await answer(first, list);
  return {
    el,
    get,
    first,
    lists,
    settle,
    answer,
    post: (path: string) => backend.expectOne({ method: 'POST', url: `/api/notifications${path}` }),
    ask: (method: string, path: string) =>
      backend.expectOne({ method, url: `/api/notifications${path}` }),
    nothing: () => backend.verify(),
    rows: () => [...el.querySelectorAll<HTMLElement>('[data-testid=notification]')],
    click: async (id: string) => {
      get(id).click();
      await settle();
    },
  };
}

describe('NotificationsPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows what happened, and says that the person has seen it', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    const [mention, exported] = page.rows();
    expect(mention.textContent).toContain('New: ');
    expect(mention.textContent).toContain('Ada Lovelace mentioned you.');
    expect(mention.textContent).toContain('@grace can you look at the engine?');
    expect(mention.textContent).toContain('Engines');
    expect(mention.querySelector('.avatar')!.textContent.trim()).toBe('A');
    expect(mention.querySelector('time')!.dateTime).toBe('2026-12-22T09:30:00+00:00');
    expect(exported.textContent).not.toContain('New: ');
    expect(exported.querySelector('a')).toBeNull();
    expect(exported.querySelector('.avatar svg')).not.toBeNull();
  });

  it('marks an entry when the person opens it', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    const link = page.rows()[0].querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/stories/7?reply=12#reply-12');
    link.click();
    expect(page.post('/read').request.body).toEqual({ ids: [wire.list.items[0].id] });
    await page.settle();
    expect(TestBed.inject(Router).url).toBe('/stories/7?reply=12#reply-12');
  });

  it('marks all read, and says why when it can’t', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    await page.click('notifications-read-all');
    await page.answer(page.post('/read'), { detail: 'Try again in a minute.' }, refused);
    expect(page.el.querySelector('[role=alert]')!.textContent).toContain('Try again in a minute.');
    expect(page.rows()[0].textContent).toContain('New: ');

    const say = vi.spyOn(TestBed.inject(Announcer), 'announce');
    await page.click('notifications-read-all');
    const request = page.post('/read');
    expect(request.request.body).toEqual({});
    await page.answer(request, null);
    expect(page.el.querySelector('[role=alert]')).toBeNull();
    expect(page.rows()[0].textContent).not.toContain('New: ');
    expect(say).toHaveBeenCalledWith('All are marked read.');
  });

  it('keeps the view in the address', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    expect(page.first.request.params.keys()).toEqual([]);
    expect(page.get('notifications-all').getAttribute('aria-current')).toBe('page');

    await page.click('notifications-unread');
    expect(TestBed.inject(Router).url).toBe('/notifications?show=unread');
    const [onlyUnread] = page.lists();
    expect(onlyUnread.request.params.get('unread')).toBe('true');
    await page.answer(onlyUnread, { items: [], nextCursor: null });
    expect(page.get('notifications-empty').textContent).toContain('You’re all caught up');
    expect(page.get('notifications-read-all')).toBeNull();

    await page.click('notifications-mentions');
    const [mentions] = page.lists();
    expect(mentions.request.params.get('kind')).toBe('mention,reply');
    expect(mentions.request.params.has('unread')).toBe(false);
    expect(page.get('notifications-mentions').getAttribute('aria-current')).toBe('page');
  });

  it('opens at the view of its address, and at All for one it doesn’t know', async () => {
    const page = await open({ items: [], nextCursor: null }, '/notifications?show=unread');
    expect(page.first.request.params.get('unread')).toBe('true');
    TestBed.resetTestingModule();
    const other = await open({ items: [], nextCursor: null }, '/notifications?show=nothing');
    expect(other.first.request.params.keys()).toEqual([]);
    expect(other.get('notifications-empty').textContent).toContain('will be here.');
  });

  it('reads the next page', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    page.el.querySelector<HTMLButtonElement>('app-load-more button')!.click();
    const [next] = page.lists();
    expect(next.request.params.get('cursor')).toBe(wire.list.nextCursor);
    await page.answer(next, { items: [{ ...unread, id: 'n3' }], nextCursor: null });
    expect(page.rows()).toHaveLength(3);
    page.nothing();
  });

  it('offers what came while the page was open', async () => {
    const page = await open();
    page.post('/seen').flush(null);
    const refreshed = TestBed.inject(Notifications).refresh();
    page.ask('GET', '/count').flush({ count: 2 });
    await refreshed;
    await page.settle();
    expect(page.get('notifications-new').textContent).toContain('Show 2 new');
    await page.click('notifications-new');
    expect(page.rows()).toHaveLength(2);
    const [again] = page.lists();
    await page.answer(again, { items: [{ ...unread, id: 'n9' }, ...wire.list.items] });
    page.post('/seen').flush(null);
    expect(page.rows()).toHaveLength(3);
    expect(page.get('notifications-new')).toBeNull();
  });

  it('says that the list didn’t load, and doesn’t call it seen', async () => {
    const { backend } = setup();
    const harness = await RouterTestingHarness.create('/notifications');
    backend.expectOne('/api/notifications').flush({ detail: 'Not now.' }, refused);
    await settled(harness);
    const el = harness.routeNativeElement!;
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Not now.');
    expect(el.textContent).not.toContain('Nothing here yet');
    backend.verify();
    el.querySelector<HTMLButtonElement>('app-load-error button')!.click();
    backend.expectOne('/api/notifications').flush(wire.list);
    await settled(harness);
    expect(el.querySelectorAll('[data-testid=notification]')).toHaveLength(2);
  });
});

describe('NotificationSettings', () => {
  afterEach(() => vi.restoreAllMocks());

  async function choosing(choices = true) {
    const { backend } = setup(undefined, choices);
    const harness = await RouterTestingHarness.create('/settings/notifications');
    const el = harness.routeNativeElement!;
    const answer = async (request: TestRequest, body: object | null, options = {}) => {
      request.flush(body, options);
      await settled(harness);
    };
    if (choices) await answer(backend.expectOne('/api/notifications/choices'), wire.choices);
    const like = () => el.querySelector<HTMLSelectElement>('#notify-like')!;
    return {
      el,
      like,
      answer,
      ask: (method: string, path: string) =>
        backend.expectOne({ method, url: `/api/notifications/choices${path}` }),
      choose: (value: string) => {
        like().value = value;
        like().dispatchEvent(new Event('change'));
      },
    };
  }

  it('saves each change and says so', async () => {
    const page = await choosing();
    const say = vi.spyOn(TestBed.inject(Announcer), 'announce');
    expect(page.like().value).toBe('everyone');
    expect(page.like().labels![0].textContent).toBe('Likes');
    const other = page.el.querySelector<HTMLSelectElement>('#notify-conversation')!;
    expect(other.value).toBe('off');
    expect(page.el.querySelector('#' + other.getAttribute('aria-describedby'))!.textContent).toBe(
      'Replies where you wrote before.'
    );
    page.choose('off');
    const request = page.ask('PUT', '/like');
    expect(request.request.body).toEqual({ value: 'off' });
    await page.answer(request, null);
    expect(page.like().value).toBe('off');
    expect(say).toHaveBeenCalledWith('Likes: Off. Saved.');
  });

  it('goes back to what is stored when that fails', async () => {
    const page = await choosing();
    page.choose('off');
    await page.answer(page.ask('PUT', '/like'), { detail: 'Not now.' }, refused);
    expect(page.like().value).toBe('everyone');
    expect(page.el.querySelector('[role=alert]')!.textContent).toContain('Not now.');
  });

  it('leads to the choices for email, also without choices of its own', async () => {
    const { el } = await choosing(false);
    expect(el.querySelector('select')).toBeNull();
    const email = el.querySelector<HTMLAnchorElement>('[data-testid=notification-email]')!;
    expect(email.href).toMatch(/^https:\/\/account\.example\.com\/account\/email\?/);
  });

  it('is one step from the notifications', async () => {
    const page = await open();
    expect(page.get('notification-settings').getAttribute('href')).toBe('/settings/notifications');
  });
});

describe('Notifications', () => {
  @Component({ selector: 'app-frame', template: '' })
  class Frame {
    constructor() {
      inject(Notifications).watch();
    }
  }

  let visible: DocumentVisibilityState;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    visible = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('counts at the start, after a page, on coming back and every minute, until the frame goes', async () => {
    const { backend } = setup();
    const { count } = TestBed.inject(Notifications);
    const asked = async (answer: number) => {
      backend.expectOne('/api/notifications/count').flush({ count: answer });
      await Promise.resolve();
      await Promise.resolve();
      expect(count()).toBe(answer);
    };
    const frame = TestBed.createComponent(Frame);
    await frame.whenStable();
    await asked(1);
    await TestBed.inject(Router).navigateByUrl('/elsewhere');
    await asked(2);
    document.dispatchEvent(new Event('visibilitychange'));
    await asked(3);
    vi.advanceTimersByTime(60_000);
    await asked(4);
    visible = 'hidden';
    vi.advanceTimersByTime(60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    backend.verify();
    visible = 'visible';
    frame.destroy();
    vi.advanceTimersByTime(60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await TestBed.inject(Router).navigateByUrl('/another');
    backend.verify();
  });

  it('keeps the number when a count fails, and drops one that was overtaken', async () => {
    const { backend } = setup();
    const notifications = TestBed.inject(Notifications);
    const count = async (then: (request: TestRequest) => void) => {
      const done = notifications.refresh();
      then(backend.expectOne('/api/notifications/count'));
      await done;
    };
    await count((request) => request.flush({ count: 5 }));
    await count((request) => request.flush(null, refused));
    expect(notifications.count()).toBe(5);

    const late = notifications.refresh();
    const request = backend.expectOne('/api/notifications/count');
    const seen = notifications.seen();
    request.flush({ count: 5 });
    backend.expectOne('/api/notifications/seen').flush(null, refused);
    await Promise.all([late, seen]);
    expect(notifications.count()).toBe(0);
  });

  it('asks nothing for somebody who isn’t signed in', async () => {
    const { backend } = setup(new StubAuthProvider());
    await TestBed.inject(Notifications).refresh();
    backend.verify();
    expect(TestBed.inject(Notifications).count()).toBe(0);
  });
});
