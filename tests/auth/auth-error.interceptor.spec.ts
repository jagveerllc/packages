import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { provideTestConfig, provideStubAuth, StubAuthProvider } from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';
import { authTokenInterceptor, authErrorInterceptor } from '@jagveerllc/platform/auth';

function setup(signedIn = true) {
  const stub = new StubAuthProvider();
  if (signedIn) {
    stub.signIn();
  }
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(stub),
      provideHttpClient(withInterceptors([authErrorInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return {
    stub,
    http: TestBed.inject(HttpClient),
    backend: TestBed.inject(HttpTestingController),
    toast: vi.spyOn(TestBed.inject(ToastService), 'error'),
    logout: vi.spyOn(stub, 'logout'),
  };
}

async function failWith(http: HttpClient, backend: HttpTestingController, status: number) {
  const request = firstValueFrom(http.get('/api/projects'));
  backend.expectOne('/api/projects').flush({}, { status, statusText: 'Error' });
  await expect(request).rejects.toMatchObject({ status });
  await new Promise((resolve) => setTimeout(resolve));
}

describe('authErrorInterceptor', () => {
  it('shows a session-expired toast and logs out on 401', async () => {
    const { http, backend, toast, logout } = setup();

    await failWith(http, backend, 401);

    expect(toast).toHaveBeenCalledWith('You are signed out. Please sign in again.');
    expect(logout).toHaveBeenCalledTimes(1);
    expect(logout).toHaveBeenCalledWith({ endSession: false, returnUrl: '/' });
  });

  it('does not sign out a new account when the previous account receives a late 401', async () => {
    const { http, stub, backend, toast, logout } = setup();
    const result = firstValueFrom(http.get('/api/projects'));
    stub.signIn({ sub: 'second' });
    backend.expectOne('/api/projects').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(result).rejects.toMatchObject({ status: 401 });
    expect(toast).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('shows one message for several failures at once', async () => {
    const { http, backend, toast, logout } = setup();
    const requests = ['/api/a', '/api/b'].map((url) => firstValueFrom(http.get(url)));
    for (const url of ['/api/a', '/api/b'])
      backend.expectOne(url).flush({}, { status: 401, statusText: 'Unauthorized' });
    await Promise.allSettled(requests);
    await new Promise((resolve) => setTimeout(resolve));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('ignores 401s when nobody is signed in', async () => {
    const { http, backend, toast, logout } = setup(false);

    await failWith(http, backend, 401);

    expect(toast).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('ignores other errors', async () => {
    const { http, backend, toast, logout } = setup();

    await failWith(http, backend, 403);

    expect(toast).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });
});

it('ignores an unrelated origin or non-API 401', async () => {
  const { http, backend, logout, toast } = setup();
  for (const url of ['https://outside.example/api', '/assets/page']) {
    const request = firstValueFrom(http.get(url));
    backend.expectOne(url).flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(request).rejects.toMatchObject({ status: 401 });
  }
  expect(logout).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

it('leaves caller credentials alone but expires the rejected app session with the real chain', async () => {
  const stub = new StubAuthProvider().signIn();
  stub.token = 'session';
  const logout = vi.spyOn(stub, 'logout');
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(stub),
      provideHttpClient(withInterceptors([authTokenInterceptor, authErrorInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpClient);
  const backend = TestBed.inject(HttpTestingController);
  const manual = firstValueFrom(
    http.get('/api/data', { headers: { Authorization: 'Bearer external' } })
  );
  backend.expectOne('/api/data').flush({}, { status: 401, statusText: 'Unauthorized' });
  await expect(manual).rejects.toMatchObject({ status: 401 });
  expect(logout).not.toHaveBeenCalled();
  const session = firstValueFrom(http.get('/api/data'));
  await new Promise((resolve) => setTimeout(resolve));
  const req = backend.expectOne('/api/data');
  expect(req.request.headers.get('Authorization')).toBe('Bearer session');
  req.flush({}, { status: 401, statusText: 'Unauthorized' });
  await expect(session).rejects.toMatchObject({ status: 401 });
  await vi.waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
});

it('keeps the session when the rejected token was renewed while the request was out', async () => {
  const stub = Object.assign(new StubAuthProvider().signIn(), {
    token: 'old',
    tokenReplaced: (token: string) => Promise.resolve(token !== stub.token),
  });
  const logout = vi.spyOn(stub, 'logout');
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(stub),
      provideHttpClient(withInterceptors([authTokenInterceptor, authErrorInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  const toast = vi.spyOn(TestBed.inject(ToastService), 'error');
  const request = firstValueFrom(TestBed.inject(HttpClient).get('/api/data'));
  await new Promise((resolve) => setTimeout(resolve));
  stub.token = 'new';
  TestBed.inject(HttpTestingController)
    .expectOne('/api/data')
    .flush({}, { status: 401, statusText: 'Unauthorized' });
  await expect(request).rejects.toMatchObject({ status: 401 });
  await new Promise((resolve) => setTimeout(resolve));
  expect(logout).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
