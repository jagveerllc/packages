import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '@jagveerllc/platform/auth';
import {
  LANGUAGE,
  Preferences,
  SINGLE_KEYS,
  THEME,
  onOff,
  oneOf,
  someOf,
} from '@jagveerllc/platform/preferences';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';

const HIDDEN = someOf('explore.hiddenKinds', ['game', 'story', 'poem']);
const SPEED = oneOf('stories.speed', [0.5, 1, 2], 1);
const SOUND = onOff('explore.sound', false);
const refused = { status: 403, statusText: 'Forbidden' };
const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(auth = new StubAuthProvider(), supportedLocales: string[] = []) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        auth,
        config: {
          customization: {
            branding: { allowUserTheme: true, theme: 'dark' },
            instance: { supportedLocales },
          },
        },
      }),
    ],
  });
  const preferences = TestBed.inject(Preferences);
  const backend = TestBed.inject(HttpTestingController);
  preferences.start();
  TestBed.tick();
  const answer = async (request: TestRequest, body: object | null, options = {}) => {
    request.flush(body, options);
    await settle();
  };
  return {
    auth,
    preferences,
    backend,
    answer,
    /** The server's side of a start. */
    loads: async (values: object, options = {}) => {
      await settle();
      await answer(backend.expectOne({ method: 'GET', url: '/api/settings' }), values, options);
    },
    put: async (key: string) => {
      await settle();
      return backend.expectOne({ method: 'PUT', url: `/api/settings/${key}` });
    },
    signIn: async (sub: string) => {
      auth.signIn({ sub });
      TestBed.tick();
      await settle();
    },
    signOut: async () => {
      await auth.logout();
      TestBed.tick();
    },
  };
}

const theme = () => document.documentElement.dataset['theme'];

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset['theme'];
  vi.restoreAllMocks();
});

it('checks what was kept', () => {
  expect([SOUND.read(true), SOUND.read('yes')]).toEqual([true, null]);
  expect([SPEED.read(2), SPEED.read(3)]).toEqual([2, null]);
  expect(HIDDEN.read(['poem', 'game', 'opera'])).toEqual(['game', 'poem']);
  expect([HIDDEN.read('poem'), HIDDEN.fallback]).toEqual([null, []]);
  expect(['', 'de', 'en-GB', '<b>', 7].map(LANGUAGE.read)).toEqual(['', 'de', 'en-GB', null, null]);
});

it('keeps a visitor’s choices in the browser, and asks the server nothing', async () => {
  const { preferences, backend } = setup();
  const hidden = preferences.value(HIDDEN);
  expect(hidden()).toEqual([]);
  expect(await preferences.set(HIDDEN, ['poem'])).toBe(true);
  expect(hidden()).toEqual(['poem']);
  expect(preferences.status()).toBe('device');
  backend.verify();
  expect(setup().preferences.value(HIDDEN)()).toEqual(['poem']);
});

it('loads what the person chose elsewhere, the theme too', async () => {
  const app = setup(new StubAuthProvider().signIn());
  expect(app.preferences.status()).toBe('loading');
  await app.loads({ theme: 'light', singleKeys: false, 'stories.speed': 2 });
  expect(app.preferences.status()).toBe('ready');
  expect(app.preferences.value(SPEED)()).toBe(2);
  expect(app.preferences.value(SINGLE_KEYS)()).toBe(false);
  expect([app.preferences.value(THEME)(), theme()]).toEqual(['light', 'light']);
  app.backend.verify();
  // The next start has them before the server answers.
  const again = setup(new StubAuthProvider().signIn());
  expect(again.preferences.value(SPEED)()).toBe(2);
});

it('gives a visitor’s choices to the person who signs in, where they have none', async () => {
  const app = setup();
  await app.preferences.set(SPEED, 2);
  await app.preferences.set(SOUND, true);
  await app.signIn('ada');
  await app.loads({ 'stories.speed': 0.5 });
  expect(app.preferences.value(SPEED)()).toBe(0.5);
  expect(app.preferences.value(SOUND)()).toBe(true);
  const sound = await app.put('explore.sound');
  expect(sound.request.body).toEqual({ value: true });
  // Nobody asked for it now, so nobody hears that it failed.
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  await app.answer(sound, { detail: 'No.' }, refused);
  expect(toast).not.toHaveBeenCalled();
  expect(app.preferences.value(SOUND)()).toBe(true);
  app.backend.verify();
});

it('shows one person nothing of another’s', async () => {
  const app = setup(new StubAuthProvider().signIn({ sub: 'ada' }));
  await app.loads({ 'explore.hiddenKinds': ['game'], theme: 'light' });
  await app.signOut();
  expect(app.preferences.value(HIDDEN)()).toEqual([]);
  expect(app.preferences.value(THEME)()).toBe('dark');
  expect(localStorage.getItem('theme.example')).toBeNull();
  await app.signIn('grace');
  await app.loads({});
  app.backend.verify();

  expect([app.preferences.value(THEME)(), theme()]).toEqual(['dark', 'dark']);
  // Without signing out first.
  localStorage.setItem('theme.example', 'light');
  localStorage.setItem('locale.example', 'de');
  localStorage.setItem(
    'example.preferences',
    JSON.stringify({ person: 'ada', values: { 'explore.hiddenKinds': ['game'] } })
  );
  const other = setup(new StubAuthProvider().signIn({ sub: 'grace' }));
  expect(other.preferences.value(HIDDEN)()).toEqual([]);
  await other.loads({});
  expect(other.preferences.value(THEME)()).toBe('dark');
  expect(other.preferences.value(LANGUAGE)()).toBe('');
  expect(localStorage.getItem('locale.example')).toBeNull();
  expect(localStorage.getItem('theme.example')).toBeNull();
});

it('holds a change at once, and saves one after the other', async () => {
  const app = setup(new StubAuthProvider().signIn());
  const early = app.preferences.set(SPEED, 2);
  expect(app.preferences.value(SPEED)()).toBe(2);
  // An answer from before the change doesn't undo it.
  await app.loads({ 'stories.speed': 0.5 });
  expect(app.preferences.value(SPEED)()).toBe(2);
  const later = app.preferences.set(SOUND, true);
  await app.answer(await app.put('stories.speed'), null);
  await app.answer(await app.put('explore.sound'), null);
  expect(await Promise.all([early, later])).toEqual([true, true]);
  app.backend.verify();
});

it('goes back to what is kept when a change can’t be saved, and says so', async () => {
  const app = setup(new StubAuthProvider().signIn());
  await app.loads({ 'stories.speed': 0.5, theme: 'dark' });
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const speed = app.preferences.set(SPEED, 2);
  await app.answer(await app.put('stories.speed'), { detail: 'Not now.' }, refused);
  expect(await speed).toBe(false);
  expect(app.preferences.value(SPEED)()).toBe(0.5);
  expect(toast).toHaveBeenCalled();

  const light = app.preferences.set(THEME, 'light');
  expect(theme()).toBe('light');
  await app.answer(await app.put('theme'), { detail: 'Not now.' }, refused);
  expect(await light).toBe(false);
  expect([app.preferences.value(THEME)(), theme()]).toEqual(['dark', 'dark']);
});

it('rolls two failed changes back to the configured default without copying a missing value', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const app = setup(new StubAuthProvider().signIn());
  await app.loads({});
  const first = app.preferences.set(THEME, 'light');
  const second = app.preferences.set(THEME, 'system');
  await app.answer(await app.put('theme'), {}, refused);
  await app.answer(await app.put('theme'), {}, refused);
  expect(await Promise.all([first, second])).toEqual([false, false]);
  expect([app.preferences.value(THEME)(), theme()]).toEqual(['dark', 'dark']);
  void app.preferences.load();
  await app.loads({});
  app.backend.verify();
});

it('says that it couldn’t load, and tries again when asked', async () => {
  const app = setup(new StubAuthProvider().signIn());
  await app.loads({ detail: 'Not now.' }, refused);
  expect([app.preferences.status(), app.preferences.error()]).toEqual(['error', 'Not now.']);
  void app.preferences.load();
  await app.loads({ 'explore.sound': true });
  expect(app.preferences.status()).toBe('ready');
  expect(app.preferences.value(SOUND)()).toBe(true);
});

it('saves the last change before the person is signed out', async () => {
  const app = setup(new StubAuthProvider().signIn());
  await app.loads({});
  void app.preferences.set(SOUND, true);
  const leaving = TestBed.inject(AuthService).logout();
  const put = await app.put('explore.sound');
  expect(app.auth.isAuthenticated()).toBe(true);
  await app.answer(put, null);
  await leaving;
  expect(app.auth.isAuthenticated()).toBe(false);
});

it('goes on after an answer that it can’t read', async () => {
  const { preferences, backend, answer, loads, put } = setup(new StubAuthProvider().signIn());
  await loads({ 'explore.sound': false });
  const again = preferences.load();
  await settle();
  const failed = expect(again).rejects.toThrow();
  await answer(backend.expectOne('/api/settings'), null);
  await failed;
  void preferences.set(SOUND, true);
  await answer(await put('explore.sound'), {});
  expect(preferences.value(SOUND)()).toBe(true);
});

it('works without storage', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const { preferences } = setup();
  expect(await preferences.set(SOUND, true)).toBe(true);
  expect(preferences.value(SOUND)()).toBe(true);
});

it('shows the language this browser kept when a saved change cannot be applied', async () => {
  const app = setup(new StubAuthProvider().signIn(), ['en-US', 'de-DE']);
  await app.loads({});
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const saved = app.preferences.set(LANGUAGE, 'de-DE');
  await app.answer(await app.put('language'), null);
  expect(await saved).toBe(false);
  expect(app.preferences.value(LANGUAGE)()).toBe('');
  void app.preferences.load();
  await app.loads({ language: 'de-DE' });
  expect(app.preferences.value(LANGUAGE)()).toBe('');
  app.backend.verify();
});
