import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import {
  provideTestConfig,
  createFakeOidcClient,
  fakeOidcUser,
  FakeUserManager,
  provideStubAuth,
  StubAuthProvider,
} from '@jagveerllc/platform/testing';
import {
  AuthService,
  OIDC_CLIENT,
  authTokenInterceptor,
  targetsHostApi,
} from '@jagveerllc/platform/auth';

function setup(token: string | null) {
  const stub = new StubAuthProvider();
  stub.token = token;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(stub),
      provideHttpClient(withInterceptors([authTokenInterceptor])),
      provideHttpClientTesting(),
    ],
  });
  return {
    stub,
    http: TestBed.inject(HttpClient),
    backend: TestBed.inject(HttpTestingController),
  };
}

/** Sends a GET and returns the Authorization header the backend saw. */
async function authorizationFor(url: string, token: string | null) {
  const { http, backend } = setup(token);
  const response = firstValueFrom(http.get(url));
  // The interceptor awaits the token before forwarding the request.
  await new Promise((resolve) => setTimeout(resolve));
  const req = backend.expectOne(url);
  const header = req.request.headers.get('Authorization');
  req.flush({});
  await response;
  backend.verify();
  return header;
}

describe('authTokenInterceptor', () => {
  it('does not dispatch a pending write if renewal adopts another account', async () => {
    const { http, stub, backend } = setup('new-token');
    stub.signIn({ sub: 'first' });
    const result = firstValueFrom(http.post('/api/save', {}));
    stub.signIn({ sub: 'second' });
    await expect(result).rejects.toThrow('signed-in account changed');
    backend.expectNone('/api/save');
  });

  it('allows a renewed session for the same account', async () => {
    const { http, stub, backend } = setup('renewed-token');
    stub.signIn();
    const result = firstValueFrom(http.post('/api/save', {}));
    stub.signIn({ name: 'New Name' });
    await new Promise((resolve) => setTimeout(resolve));
    const req = backend.expectOne('/api/save');
    expect(req.request.headers.get('Authorization')).toBe('Bearer renewed-token');
    req.flush({});
    await result;
  });

  it('sends a request made during startup as whoever is signed in once startup ends', async () => {
    // The stored session is restored first, then renewed; here the identity provider refuses (the session ended).
    const { http, stub, backend } = setup(null);
    stub.loading.set(true);
    stub.signIn({ sub: 'stored' });
    const result = firstValueFrom(http.get('/api/games'));
    void stub.logout();
    stub.loading.set(false);
    await new Promise((resolve) => setTimeout(resolve));
    const req = backend.expectOne('/api/games');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
    await expect(result).resolves.toEqual([]);
  });

  it('keeps a startup request for the same account once its session is renewed', async () => {
    const { http, stub, backend } = setup('renewed-token');
    stub.loading.set(true);
    stub.signIn({ sub: 'stored' });
    const result = firstValueFrom(http.get('/api/projects'));
    stub.loading.set(false);
    await new Promise((resolve) => setTimeout(resolve));
    const req = backend.expectOne('/api/projects');
    expect(req.request.headers.get('Authorization')).toBe('Bearer renewed-token');
    req.flush([]);
    await result;
  });

  it('fails a signed-in request as a network error, without sending it, when there is no token for now', async () => {
    // The session couldn't be renewed (identity provider unreachable) but isn't over: sent without its token
    // the request would answer 401, and that signs the user out.
    const { http, stub, backend } = setup(null);
    stub.signIn();
    const result = firstValueFrom(http.get('/api/projects'));
    await expect(result).rejects.toMatchObject({ status: 0 });
    backend.expectNone('/api/projects');
    expect(stub.isAuthenticated()).toBe(true);
  });

  it('attaches the bearer token to same-origin /api requests', async () => {
    expect(await authorizationFor('/api/projects', 'tok')).toBe('Bearer tok');
  });

  it('attaches the token to absolute URLs on this origin', async () => {
    expect(await authorizationFor(`${location.origin}/api/teams`, 'tok')).toBe('Bearer tok');
  });

  it('never sends the token to another origin', async () => {
    expect(await authorizationFor('https://api.example.com/api/projects', 'tok')).toBeNull();
  });

  it('only matches the /api path segment', async () => {
    expect(await authorizationFor('/apiary/data', 'tok')).toBeNull();
    TestBed.resetTestingModule();
    expect(await authorizationFor('/assets/config.json', 'tok')).toBeNull();
  });

  it('sends the request without a header when there is no token', async () => {
    expect(await authorizationFor('/api/projects', null)).toBeNull();
  });
});

describe('authTokenInterceptor with the OIDC provider', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('loads a public page signed out when the stored session ended while the page was away', async () => {
    // The page asks for its data while startup is still renewing the stored session, which the identity
    // provider then refuses: the request must go out signed out, not fail as "the signed-in account changed".
    let refuse!: () => void;
    const refused = new Promise<void>((resolve) => (refuse = resolve));
    vi.spyOn(FakeUserManager.prototype, 'signinSilent').mockImplementation(async () => {
      await refused;
      throw Object.assign(new Error('Invalid refresh token'), { error: 'invalid_grant' });
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fake = createFakeOidcClient({
      storedUser: fakeOidcUser({ sub: 'stored', expired: true }),
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestConfig(),
        { provide: OIDC_CLIENT, useValue: fake.load },
        provideHttpClient(withInterceptors([authTokenInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    const auth = TestBed.inject(AuthService);
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);

    const started = auth.init();
    await vi.waitFor(() => expect(auth.userId()).toBe('stored'));
    expect(auth.loading()).toBe(true);
    const games = firstValueFrom(http.get('/api/games'));
    refuse();
    await started;

    expect(auth.isAuthenticated()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve));
    const req = backend.expectOne('/api/games');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
    await expect(games).resolves.toEqual([]);
  });
});

describe('targetsHostApi', () => {
  // Relative URLs resolve against the page, like fetch() does.
  const asks = (url: string, page = 'https://app.example.com/teams/abc') => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: { baseURI: page, location: { origin: new URL(page).origin } },
        },
      ],
    });
    return TestBed.runInInjectionContext(() => targetsHostApi(url));
  };

  it.each([
    ['/api', true],
    ['/api/projects?x=1', true],
    ['https://app.example.com/api/teams', true],
    ['api/projects', false],
    ['/apix', false],
    ['/api/../password', false],
    ['https://other.example.com/api/teams', false],
    ['//other.example.com/api/teams', false],
    ['https://a@app.example.com/api', false],
    ['https://a@x.app.example.com/api', false],
  ])('%s -> %s', (url, expected) => {
    expect(asks(url)).toBe(expected);
  });

  it('never infers an API request from the page that is open', () => {
    expect(asks('profile', 'https://example.org/api/route')).toBe(false);
  });
});
