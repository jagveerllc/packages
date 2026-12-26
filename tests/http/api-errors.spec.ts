import { HttpClient } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { type ApiErrorOptions, inlineErrors } from '@jagveerllc/platform/http';
import {
  StubAuthProvider,
  provideStubAuth,
  provideTestApi,
  provideTestConfig,
} from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';

function setup(options: ApiErrorOptions = {}) {
  const auth = new StubAuthProvider().signIn();
  const workspaces = {
    accountLink: (url: string) => url + '?product=example',
    clear: vi.fn(),
    markNotReady: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(auth),
      provideTestApi({ workspaces: () => workspaces, ...options }),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const toast = TestBed.inject(ToastService);
  const router = TestBed.inject(Router);
  return {
    auth,
    workspaces,
    http: TestBed.inject(HttpClient),
    backend: TestBed.inject(HttpTestingController),
    toasts: () => toast.toasts().map(({ type, message, links }) => ({ type, message, links })),
    logout: vi.spyOn(auth, 'logout'),
    navigate: vi.spyOn(router, 'navigate').mockResolvedValue(true),
    router,
  };
}
type App = ReturnType<typeof setup>;

async function fail(app: App, status: number, body: unknown = null, options = {}, url = '/api/x') {
  const result = firstValueFrom(app.http.post(url, {}, options));
  app.backend.expectOne(url).flush(body as object, { status, statusText: 'Error' });
  await expect(result).rejects.toMatchObject({ status });
}

describe('apiErrorInterceptor', () => {
  it('says what the server said, else what the status means', async () => {
    const app = setup();
    await fail(app, 400, { type: 'invalid-request', detail: 'The name is too long.' });
    await fail(app, 409, { type: 'about:blank', title: 'Conflict' });
    await fail(app, 503, '<html>nginx</html>');
    expect(app.toasts()).toEqual([
      { type: 'error', message: 'The name is too long.', links: undefined },
      {
        type: 'error',
        message: 'Someone else changed this. Reload and try again.',
        links: undefined,
      },
      { type: 'error', message: 'The server is unavailable. Try again later.', links: undefined },
    ]);
  });

  it('reports a failure once: the page or a toast', async () => {
    const app = setup();
    await fail(app, 500, null, inlineErrors());
    expect(app.toasts()).toEqual([]);
    await fail(app, 500);
    expect(app.toasts()).toHaveLength(1);
  });

  it('offers the links of a plan problem even when the page shows the error', async () => {
    const app = setup();
    const links = { usage: 'https://account.example/usage', upgrade: 'https://account.example/up' };
    const body = { type: 'usage-limit', detail: 'No usage left.', links };
    await fail(app, 402, body, inlineErrors());
    expect(app.toasts()).toEqual([
      {
        type: 'warning',
        message: 'No usage left.',
        links: [
          { label: 'View usage', href: links.usage + '?product=example' },
          { label: 'Upgrade', href: links.upgrade + '?product=example' },
        ],
      },
    ]);
    await fail(app, 402, { type: 'usage-limit', detail: 'No usage left.' }, inlineErrors());
    expect(app.toasts()).toHaveLength(1);
  });

  it('knows the product’s own problem types, and reads a stable code before a URI type', async () => {
    const app = setup({
      links: () => ({ 'check-too-often': [['Upgrade', 'upgrade']] }),
      messages: () => ({ 403: 'Nicht erlaubt.' }),
    });
    const body = { type: 'https://example.com/problems/1', code: 'check-too-often' };
    await fail(app, 403, { ...body, links: { upgrade: 'https://account.example/' } });
    expect(app.toasts()).toMatchObject([
      { type: 'warning', message: 'Nicht erlaubt.', links: [{ label: 'Upgrade' }] },
    ]);
  });

  it('lets the product handle a problem type itself', async () => {
    const handle = vi.fn((problem: { type?: string }) => problem.type === 'admission-required');
    const app = setup({ handle });
    await fail(app, 403, { type: 'admission-required' });
    expect(app.toasts()).toEqual([]);
    await fail(app, 403, { type: 'something-else' });
    expect(app.toasts()).toHaveLength(1);
  });

  it('signs out once when the account was deleted', async () => {
    const app = setup();
    await fail(app, 403, { type: 'account-deleted' });
    await fail(app, 403, { type: 'account-deleted' });
    expect(app.workspaces.clear).toHaveBeenCalled();
    expect(app.logout).toHaveBeenCalledExactlyOnceWith({ endSession: false });
    expect(app.toasts()).toEqual([
      {
        type: 'warning',
        message: 'This account was deleted. You have been signed out.',
        links: undefined,
      },
    ]);
  });

  it('waits for the workspaces on the home page', async () => {
    const app = setup();
    const url = vi.spyOn(app.router, 'url', 'get').mockReturnValue('/w/team?tab=1');
    await fail(app, 409, { type: 'account-not-ready' });
    expect(app.workspaces.markNotReady).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledExactlyOnceWith(['/'], {
      queryParams: { returnUrl: '/w/team?tab=1' },
    });
    url.mockReturnValue('/?returnUrl=%2Fw%2Fteam');
    await fail(app, 409, { type: 'account-not-ready' });
    for (const url of ['/api/me', '/api/auth/me', '/api/workspaces']) {
      const result = firstValueFrom(app.http.get(url));
      app.backend
        .expectOne(url)
        .flush({ type: 'account-not-ready' }, { status: 409, statusText: 'Conflict' });
      await expect(result).rejects.toMatchObject({ status: 409 });
    }
    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.toasts()).toEqual([]);
  });

  it('leaves 401, other origins and another account’s late failure alone', async () => {
    const app = setup();
    await fail(app, 401);
    await fail(app, 500, null, {}, 'https://files.example/x');
    const late = firstValueFrom(app.http.post('/api/late', {}));
    app.auth.signIn({ sub: 'someone-else' });
    app.backend.expectOne('/api/late').flush(null, { status: 500, statusText: 'Error' });
    await expect(late).rejects.toMatchObject({ status: 500 });
    expect(app.toasts()).toEqual([]);
  });

  it('says that a change was not saved when the session has ended', async () => {
    const app = setup();
    await app.auth.logout();
    await fail(app, 401);
    expect(app.toasts()).toMatchObject([
      {
        type: 'warning',
        message: 'You are signed out. Please sign in again.',
        links: [{ label: 'Sign in', href: '/signin' }],
      },
    ]);
    await fail(app, 401, null, inlineErrors());
    const read = firstValueFrom(app.http.get('/api/read'));
    app.backend.expectOne('/api/read').flush(null, { status: 401, statusText: 'Error' });
    await expect(read).rejects.toMatchObject({ status: 401 });
    expect(app.toasts()).toHaveLength(1);
  });

  it('reads the problem of a failed download', async () => {
    const app = setup();
    const result = firstValueFrom(app.http.post('/api/export', {}, { responseType: 'blob' }));
    const body = new Blob([JSON.stringify({ type: 'too-large', detail: 'Pick fewer rows.' })], {
      type: 'application/problem+json',
    });
    app.backend.expectOne('/api/export').flush(body, { status: 400, statusText: 'Error' });
    await expect(result).rejects.toMatchObject({ error: { type: 'too-large' } });
    expect(app.toasts()).toMatchObject([{ message: 'Pick fewer rows.' }]);
  });

  it('reads the problem of a failed request for bytes', async () => {
    const app = setup();
    const result = firstValueFrom(
      app.http.post('/api/frame', {}, { responseType: 'arraybuffer' })
    ).catch((error: unknown) => error);
    const text = '{"type":"gone","detail":"The recording was deleted."}';
    const body = Uint8Array.from(text, (letter) => letter.charCodeAt(0)).buffer;
    app.backend.expectOne('/api/frame').flush(body, {
      status: 410,
      statusText: 'Gone',
      headers: { 'Content-Type': 'application/problem+json' },
    });
    expect(await result).toMatchObject({ error: { type: 'gone' } });
    expect(app.toasts()).toMatchObject([{ message: 'The recording was deleted.' }]);
  });

  it('sends a read again twice after a server error, and nothing else', async () => {
    vi.useFakeTimers();
    try {
      const app = setup();
      const read = firstValueFrom(app.http.get('/api/list')).catch((error: unknown) => error);
      const flush = () =>
        app.backend.expectOne('/api/list').flush(null, { status: 502, statusText: 'Error' });
      flush();
      app.backend.expectNone('/api/list');
      await vi.advanceTimersByTimeAsync(1000);
      flush();
      await vi.advanceTimersByTimeAsync(2000);
      flush();
      expect(await read).toMatchObject({ status: 502 });
      expect(app.toasts()).toHaveLength(1);

      const missing = firstValueFrom(app.http.get('/api/none')).catch((error: unknown) => error);
      app.backend.expectOne('/api/none').flush(null, { status: 404, statusText: 'Error' });
      expect(await missing).toMatchObject({ status: 404 });
    } finally {
      vi.useRealTimers();
    }
  });
});
