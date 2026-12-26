import { InjectionToken, inject } from '@angular/core';
import type { AuthProvider } from './auth.types';
import { OidcAuthProvider } from './oidc-auth.provider';

/** Tests replace it with `provideStubAuth()`. */
export const AUTH_PROVIDER = new InjectionToken<AuthProvider>('AUTH_PROVIDER', {
  providedIn: 'root',
  factory: () => inject(OidcAuthProvider),
});
