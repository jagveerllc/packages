import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  HomeScreen,
  HomeScreenSteps,
  HomeScreenSuggestion,
  UserMenu,
  catchInstallPrompt,
} from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

const IPHONE = { standalone: false };
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/158.0.0.0 Mobile' };
const DAY = 24 * 60 * 60 * 1000;
const KEY = 'example.homeScreen';

catchInstallPrompt(window);

/** The browser's offer, which it makes on Android. */
function offer(prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' })) {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
  window.dispatchEvent(event);
  return { event, prompt };
}

@Component({
  imports: [HomeScreenSteps, HomeScreenSuggestion, UserMenu],
  template: `<app-home-screen-suggestion /><app-user-menu
      [(open)]="open"
    /><app-home-screen-steps />`,
})
class Frame {
  readonly open = signal(true);
}

async function open(device: object = {}, { manifest = true, signedIn = true } = {}) {
  for (const [name, value] of Object.entries(device))
    Object.defineProperty(navigator, name, { value, configurable: true });
  if (manifest) document.head.insertAdjacentHTML('beforeend', '<link rel="manifest" href="/m">');
  const auth = new StubAuthProvider();
  if (signedIn) auth.signIn();
  TestBed.configureTestingModule({ providers: [provideTestApp({ auth })] });
  const fixture = TestBed.createComponent(Frame);
  document.body.append(fixture.nativeElement);
  await fixture.whenStable();
  const find = (id: string) =>
    fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const click = async (id: string) => {
    find(id)!.click();
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  };
  return { fixture, find, click, homeScreen: TestBed.inject(HomeScreen) };
}

describe('HomeScreen', () => {
  afterEach(() => {
    for (const name of ['standalone', 'userAgent']) Reflect.deleteProperty(navigator, name);
    document.querySelector('link[rel="manifest"]')?.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('is only for phones and tablets, and for an app that can be installed', async () => {
    const { homeScreen, find } = await open();
    expect(homeScreen.way()).toBe('computer');
    expect(find('user-menu-home-screen')).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();

    TestBed.resetTestingModule();
    document.querySelector('link[rel="manifest"]')!.remove();
    expect((await open(IPHONE, { manifest: false })).homeScreen.way()).toBe('none');
  });

  it('is gone in the app that was opened from the home screen', async () => {
    expect((await open({ standalone: true })).homeScreen.way()).toBe('none');
    TestBed.resetTestingModule();
    Reflect.deleteProperty(navigator, 'standalone');
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(display-mode: standalone)',
      addEventListener: () => undefined,
    }));
    expect((await open(ANDROID)).homeScreen.way()).toBe('none');
  });

  it('shows the steps on an iPhone, where the browser asks nobody', async () => {
    const { find, click, homeScreen } = await open(IPHONE);
    expect(homeScreen.way()).toBe('apple');
    expect(find('user-menu-home-screen')!.textContent).toContain('Add to home screen');
    await click('user-menu-home-screen');
    const steps = find('home-screen-steps')!;
    expect(steps.querySelector('h2')!.textContent).toBe('Add Example to your home screen');
    expect(steps.querySelectorAll('li')).toHaveLength(3);
    expect(steps.textContent).toContain('Tap Share');
    expect(steps.textContent).toContain('Sign in once more when you open it there.');
    await click('close-dialog');
    expect(find('home-screen-steps')).toBeNull();
    expect(document.activeElement).toBe(find('user-menu'));
  });

  it('also recognizes iOS without the standalone property', async () => {
    const { homeScreen } = await open({ userAgent: 'Mozilla/5.0 (iPhone) CriOS' });
    expect(homeScreen.way()).toBe('apple');
  });

  it('tells only somebody who is signed in to sign in again', async () => {
    const { find, homeScreen, fixture } = await open(IPHONE, { signedIn: false });
    await homeScreen.add();
    await fixture.whenStable();
    expect(find('home-screen-steps')!.textContent).toContain('open this page in Safari');
    expect(find('home-screen-steps')!.textContent).not.toContain('Sign in');
  });

  it('lets the browser ask on Android, and shows the steps once its offer is used up', async () => {
    const { find, click, homeScreen } = await open(ANDROID);
    expect(homeScreen.way()).toBe('android');
    const { event, prompt } = offer();
    expect(event.defaultPrevented).toBe(true);
    expect(homeScreen.way()).toBe('prompt');
    await click('user-menu-home-screen');
    expect(prompt).toHaveBeenCalledOnce();
    expect(find('home-screen-steps')).toBeNull();

    expect(homeScreen.way()).toBe('android');
    await homeScreen.add();
    expect(prompt).toHaveBeenCalledOnce();
    expect(homeScreen.explained()).toBe(true);
    homeScreen.close();

    offer(vi.fn().mockRejectedValue(new DOMException('Used', 'InvalidStateError')));
    await homeScreen.add();
    expect(homeScreen.explained()).toBe(true);

    window.dispatchEvent(new Event('appinstalled'));
    expect(homeScreen.way()).toBe('none');
  });

  it('suggests it once, to somebody who has come back on another day', async () => {
    expect((await open(IPHONE)).find('home-screen-suggestion')).toBeNull();
    expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(Date.now() - DAY);

    TestBed.resetTestingModule();
    localStorage.setItem(KEY, String(Date.now() - DAY));
    const second = await open(IPHONE);
    expect(second.find('home-screen-suggestion')!.textContent).toContain('Put Example on your');
    await second.click('home-screen-dismiss');
    expect(second.find('home-screen-suggestion')).toBeNull();
    expect(second.homeScreen.possible()).toBe(true);

    TestBed.resetTestingModule();
    expect((await open(IPHONE)).find('home-screen-suggestion')).toBeNull();
  });

  it('takes the suggestion for answered once somebody has asked for the steps', async () => {
    localStorage.setItem(KEY, String(Date.now() - DAY));
    const { click, find } = await open(IPHONE);
    await click('home-screen-add');
    expect(find('home-screen-steps')).not.toBeNull();
    expect(find('home-screen-suggestion')).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('done');
  });

  it('suggests nothing where the browser keeps nothing', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Refused', 'SecurityError');
    });
    const { find } = await open(IPHONE);
    expect(find('home-screen-suggestion')).toBeNull();
    vi.restoreAllMocks();
  });
});
