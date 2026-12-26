import {
  FetchBackend,
  HttpBackend,
  HttpClient,
  type HttpRequest,
  HttpXhrBackend,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { lastValueFrom, of } from 'rxjs';
import { UPLOAD_HTTP, provideApi } from '@jagveerllc/platform/http';
import { StubAuthProvider, provideStubAuth, provideTestConfig } from '@jagveerllc/platform/testing';

function setup() {
  const auth = new StubAuthProvider().signIn();
  auth.token = 'access';
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideTestConfig(), provideStubAuth(auth), provideApi()],
  });
}

function watch(backend: typeof FetchBackend | typeof HttpXhrBackend) {
  const seen: (string | null)[] = [];
  vi.spyOn(backend.prototype, 'handle').mockImplementation((req: HttpRequest<unknown>) => {
    seen.push(req.headers.get('Authorization'));
    return of();
  });
  return seen;
}

afterEach(() => vi.restoreAllMocks());

it('sends requests with the bearer token', async () => {
  setup();
  const fetched = watch(FetchBackend);
  await lastValueFrom(TestBed.inject(HttpClient).get('/api/x'), { defaultValue: null });
  expect(fetched).toEqual(['Bearer access']);
});

it('sends an upload the same way, over XMLHttpRequest', async () => {
  setup();
  const uploaded = watch(HttpXhrBackend);
  await lastValueFrom(TestBed.inject(UPLOAD_HTTP).post('/api/x', 'zip'), { defaultValue: null });
  expect(uploaded).toEqual(['Bearer access']);
  expect(TestBed.inject(HttpBackend)).not.toBeInstanceOf(HttpXhrBackend);
});
