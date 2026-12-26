import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { type EnvironmentProviders, makeEnvironmentProviders } from '@angular/core';
import { provideRouter } from '@angular/router';
import {
  API_ERROR_OPTIONS,
  type ApiErrorOptions,
  UPLOAD_HTTP,
  apiErrorInterceptor,
} from '@jagveerllc/platform/http';
import { StubAuthProvider, provideStubAuth } from './auth.testing';
import { type TestSettings, provideTestConfig } from './config.testing';

/**
 * `provideApi` for tests: failures become messages as in the app, requests and uploads go to `HttpTestingController`,
 * and no token is attached, so `expectOne` sees a request at once. It needs a configuration and a person:
 * {@link provideTestApp} has all of it.
 */
export function provideTestApi(options: ApiErrorOptions = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: API_ERROR_OPTIONS, useValue: options },
    provideHttpClient(withInterceptors([apiErrorInterceptor])),
    provideHttpClientTesting(),
    { provide: UPLOAD_HTTP, useExisting: HttpClient },
  ]);
}

export interface TestAppOptions {
  config?: TestSettings;
  /** Default: someone is signed in. `new StubAuthProvider()` is a visitor. */
  auth?: StubAuthProvider;
  api?: ApiErrorOptions;
}

/**
 * Everything around the component or service under test: an empty router, the configuration, a signed-in person and the
 * API. A test with routes adds its own `provideRouter(…)` after it.
 */
export function provideTestApp(options: TestAppOptions = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideRouter([]),
    provideTestConfig(options.config),
    provideStubAuth(options.auth ?? new StubAuthProvider().signIn()),
    provideTestApi(options.api),
  ]);
}
