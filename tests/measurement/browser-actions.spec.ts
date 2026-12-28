import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BrowserActions } from '@jagveerllc/platform/measurement';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

const YES =
  'theme=dark; __Host-jv-consent=v1.yes.1900000000; __Host-jv-ga=v1.G-ABC1234567.1.2.3.1900000000';
const settle = () => new Promise((resolve) => setTimeout(resolve));

function setup(url = 'https://example.org/?privacy=analytics') {
  const auth = new StubAuthProvider().signIn();
  auth.token = 'a token';
  const page = { cookie: YES };
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        auth,
        config: { customization: { navigation: { customLinks: [{ label: 'A link', url }] } } },
      }),
    ],
  });
  // The rest of the test needs the real document.
  const actions = TestBed.runInInjectionContext(() => {
    const document = TestBed.inject(DOCUMENT);
    vi.spyOn(document, 'cookie', 'get').mockImplementation(() => page.cookie);
    return TestBed.inject(BrowserActions);
  });
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  return { actions, auth, page, fetch };
}

describe('BrowserActions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('tells the server of the app, and nobody else', async () => {
    const { actions, fetch } = setup();
    actions.count('music_played');
    await settle();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      '/api/measurement/music_played',
      expect.objectContaining({
        method: 'POST',
        mode: 'same-origin',
        referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Bearer a token' },
      })
    );
  });

  it('does nothing for people who did not accept, are not signed in, or where nothing is measured', async () => {
    const { actions, auth, page, fetch } = setup();
    for (const cookie of [
      '',
      YES.replace('.yes.', '.no.'),
      YES.replace('__Host-jv-consent', 'other'),
    ]) {
      page.cookie = cookie;
      actions.count('music_played');
    }
    page.cookie = YES;
    auth.isAuthenticated.set(false);
    actions.count('music_played');
    await settle();
    expect(fetch).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const off = setup('https://example.org/help');
    off.actions.count('music_played');
    await settle();
    expect(off.fetch).not.toHaveBeenCalled();
  });

  it('asks again after it waited for a token', async () => {
    const { actions, page, fetch } = setup();
    actions.count('music_played');
    page.cookie = '';
    await settle();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a failure to itself', async () => {
    const { actions, fetch } = setup();
    fetch.mockRejectedValue(new TypeError('offline'));
    actions.count('music_played');
    await settle();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
