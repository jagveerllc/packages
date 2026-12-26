import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthService } from '@jagveerllc/platform/auth';
import {
  NotificationSettings,
  Notifications,
  PushDevice,
} from '@jagveerllc/platform/notifications';
import { HomeScreen } from '@jagveerllc/platform/shell';
import {
  StubAuthProvider,
  provideStubAuth,
  provideTestApi,
  provideTestConfig,
} from '@jagveerllc/platform/testing';

@Component({ selector: 'app-frame', template: '' })
class Frame {
  constructor() {
    TestBed.inject(Notifications).watch();
  }
}

const KEY = 'BAAB';
const bytes = (key: string) =>
  Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
    .buffer;

/** A browser's side of push. `permission` is what the person answered before, and `answer` what they say when asked. */
function browser({
  permission = 'default',
  answer = 'granted',
  key = null as string | null,
  standalone = false,
} = {}) {
  let made = 0;
  let current = key && subscription(key);
  function subscription(applicationServerKey: string) {
    const endpoint = `https://push.example.com/${++made}`;
    return {
      endpoint,
      options: { applicationServerKey: bytes(applicationServerKey) },
      toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: vi.fn(async () => {
        current = null;
        return true;
      }),
    };
  }
  const pushManager = {
    getSubscription: async () => current,
    subscribe: vi.fn(async (options: { applicationServerKey: string }) => {
      current = subscription(options.applicationServerKey);
      return current;
    }),
  };
  const listeners: ((event: object) => void)[] = [];
  const registration = { pushManager };
  const serviceWorker = {
    register: vi.fn(async () => registration),
    ready: Promise.resolve(registration),
    getRegistration: async () => registration,
    addEventListener: (_: string, listener: (event: object) => void) => listeners.push(listener),
  };
  const notification = {
    permission,
    requestPermission: vi.fn(async () => (notification.permission = answer)),
  };
  if (standalone) Object.assign(navigator, { standalone: false });
  else {
    vi.stubGlobal('Notification', notification);
    vi.stubGlobal('PushManager', class {});
    Object.defineProperty(navigator, 'serviceWorker', { value: serviceWorker, configurable: true });
  }
  return {
    pushManager,
    serviceWorker,
    current: () => current,
    send: (event: object) => listeners[0](event),
  };
}

function setup({ push = true, auth = new StubAuthProvider().signIn() } = {}) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'settings/notifications', component: NotificationSettings },
        { path: '**', component: Frame },
      ]),
      provideTestConfig({ customization: { features: { push } } }),
      provideStubAuth(auth),
      provideTestApi(),
    ],
  });
  return {
    auth,
    device: TestBed.inject(PushDevice),
    backend: TestBed.inject(HttpTestingController),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

/** Answers what the device asks the server when it is turned on. */
async function answer(backend: HttpTestingController, key = KEY) {
  await settle();
  backend.expectOne({ method: 'GET', url: '/api/push' }).flush({ key });
  await settle();
  const put = backend.expectOne({ method: 'PUT', url: '/api/push' });
  put.flush(null);
  await settle();
  return put.request.body as { endpoint: string };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(navigator, 'standalone');
});

it('is nowhere while the instance has it off or the browser can’t', async () => {
  const { serviceWorker } = browser();
  const { device } = setup({ push: false });
  await device.renew();
  expect(device.state()).toBe('none');
  expect(serviceWorker.register).not.toHaveBeenCalled();
});

it('tells the server where to write, until the person stops it', async () => {
  const { pushManager, serviceWorker, current } = browser();
  const { device, backend } = setup();
  await device.renew();
  expect(device.state()).toBe('off');

  const turning = device.turnOn();
  const sent = await answer(backend);
  await turning;
  expect(sent.endpoint).toBe('https://push.example.com/1');
  expect(serviceWorker.register).toHaveBeenCalledWith('/push-worker.js');
  expect(pushManager.subscribe).toHaveBeenCalledWith({
    userVisibleOnly: true,
    applicationServerKey: KEY,
  });
  expect(device.state()).toBe('on');

  const stopping = device.turnOff();
  await settle();
  const gone = backend.expectOne({ method: 'DELETE', url: '/api/push' });
  expect(gone.request.body).toEqual({ endpoint: sent.endpoint });
  // Nothing is lost when the server doesn't hear it.
  gone.flush(null, { status: 403, statusText: 'Forbidden' });
  await stopping;
  expect([device.state(), current()]).toEqual(['off', null]);
});

it('says when the person doesn’t want it', async () => {
  browser({ answer: 'denied' });
  const { device, backend } = setup();
  await device.renew();
  await device.turnOn();
  expect(device.state()).toBe('blocked');
  backend.expectNone('/api/push');
});

it('starts again with the app, with a new address after the server’s key changed', async () => {
  localStorage.setItem('example.push', 'user-1');
  const { pushManager } = browser({ permission: 'granted', key: KEY });
  const { device, backend } = setup();
  const again = device.renew();
  expect(device.state()).toBe('on');
  expect((await answer(backend)).endpoint).toBe('https://push.example.com/1');
  await again;

  const changed = device.renew();
  expect((await answer(backend, 'BBBB')).endpoint).toBe('https://push.example.com/2');
  await changed;
  expect(pushManager.subscribe).toHaveBeenCalledOnce();
});

it('never writes to somebody who didn’t ask for it', async () => {
  localStorage.setItem('example.push', 'somebody-else');
  const { current } = browser({ permission: 'granted', key: KEY });
  const { device, backend } = setup();
  await device.renew();
  expect([device.state(), current(), localStorage.getItem('example.push')]).toEqual([
    'off',
    null,
    null,
  ]);
  backend.expectNone('/api/push');
});

it('ends when the person signs out, while the request is still in their name', async () => {
  localStorage.setItem('example.push', 'user-1');
  const { current } = browser({ permission: 'granted', key: KEY });
  const { auth, device, backend } = setup();
  void device.renew();
  await answer(backend);
  const leaving = TestBed.inject(AuthService).logout();
  await settle();
  expect(auth.isAuthenticated()).toBe(true);
  backend.expectOne({ method: 'DELETE', url: '/api/push' }).flush(null);
  await leaving;
  expect([auth.isAuthenticated(), current()]).toEqual([false, null]);
});

it('opens what was pressed without loading the app again', async () => {
  const { send } = browser();
  setup();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const port = { postMessage: vi.fn() };
  send({ data: { open: '/posts/1#reply' }, ports: [port] });
  expect(navigate).toHaveBeenCalledWith('/posts/1#reply');
  expect(port.postMessage).toHaveBeenCalled();
});

describe('in the settings', () => {
  async function open() {
    const { backend } = setup();
    const harness = await RouterTestingHarness.create('/elsewhere');
    await harness.navigateByUrl('/settings/notifications');
    backend
      .match((request) => request.url.endsWith('/count'))
      .forEach((r) => r.flush({ count: 0 }));
    const settled = async () => {
      await settle();
      await harness.fixture.whenStable();
    };
    await settled();
    const get = (id: string) =>
      harness.routeNativeElement!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    return { backend, settled, text: () => get('notification-device')?.textContent, get };
  }

  it('is turned on with one press and off with another', async () => {
    browser();
    const { backend, settled, text, get } = await open();
    const button = get('notification-device-turn')!;
    expect(button.textContent).toContain('Notify me on this device');
    button.focus();
    button.click();
    await answer(backend);
    await settled();
    expect(text()).toContain('This device notifies you');
    expect(document.activeElement).toBe(button);

    button.click();
    await settle();
    backend.expectOne({ method: 'DELETE', url: '/api/push' }).flush(null);
    await settled();
    expect(button.textContent).toContain('Notify me on this device');
  });

  it('says how it works on an iPhone, and nothing where it isn’t there', async () => {
    browser({ standalone: true });
    document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="/m">');
    const { text, get } = await open();
    document.querySelector('link[rel="manifest"]')!.remove();
    expect(text()).toContain('only of apps on the home screen');
    expect(get('notification-device-turn')).toBeNull();
    get('notification-home-screen')!.click();
    expect(TestBed.inject(HomeScreen).explained()).toBe(true);
    TestBed.resetTestingModule();
    Reflect.deleteProperty(navigator, 'standalone');
    expect((await open()).text()).toBeUndefined();
  });
});
