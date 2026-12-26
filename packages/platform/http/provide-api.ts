import {
  HttpClient,
  type HttpInterceptorFn,
  provideHttpClient,
  withFetch,
  withInterceptors,
  withXhr,
} from '@angular/common/http';
import {
  EnvironmentInjector,
  type EnvironmentProviders,
  InjectionToken,
  createEnvironmentInjector,
  inject,
  makeEnvironmentProviders,
} from '@angular/core';
import { authErrorInterceptor, authTokenInterceptor } from '@jagveerllc/platform/auth';
import { API_ERROR_OPTIONS, type ApiErrorOptions, apiErrorInterceptor } from './api-errors';

/**
 * What every API request passes through, in order. Responses come back in reverse, so the first one sees every failure
 * last: retries and messages, the bearer token (again on each retry), then 401s and the end of the session.
 */
const API_INTERCEPTORS: HttpInterceptorFn[] = [
  apiErrorInterceptor,
  authTokenInterceptor,
  authErrorInterceptor,
];

/** The app's `HttpClient`: `provideApi({ workspaces: () => inject(WorkspaceService) })` in its providers. */
export function provideApi(options: ApiErrorOptions = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: API_ERROR_OPTIONS, useValue: options },
    provideHttpClient(withFetch(), withInterceptors(API_INTERCEPTORS)),
  ]);
}

/**
 * An HttpClient for uploads that report their progress (`reportProgress` with `observe: 'events'`). The app's own
 * client runs on fetch, which reports none. Otherwise an upload is like any other API request.
 */
export const UPLOAD_HTTP = new InjectionToken<HttpClient>('UPLOAD_HTTP', {
  providedIn: 'root',
  factory: () =>
    createEnvironmentInjector(
      [provideHttpClient(withXhr(), withInterceptors(API_INTERCEPTORS))],
      inject(EnvironmentInjector)
    ).get(HttpClient),
});
