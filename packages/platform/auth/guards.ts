import { inject } from '@angular/core';
import {
  type CanActivateChildFn,
  type CanActivateFn,
  type CanMatchFn,
  Router,
  type UrlTree,
} from '@angular/router';
import { AuthService } from './auth.service';
import { signInLink } from './sign-in-link';
import { signInReturnUrl } from './return-url';

export const SIGN_IN_PATH = '/signin';

/** Needs a signed-in person. A visitor signs in first and comes back to the address they asked for. */
export const authGuard: CanActivateFn & CanActivateChildFn = async (_route, state) =>
  (await signInRedirect(state.url)) ?? true;

/**
 * For a guard that needs to know who is signed in before anything else: Angular runs the guards of a route at the same
 * time. Call it in an injection context, before the first `await`. Null for a signed-in person.
 */
export function signInRedirect(returnUrl?: string): Promise<UrlTree | null> {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth
    .init()
    .then(() =>
      auth.isAuthenticated()
        ? null
        : router.createUrlTree([SIGN_IN_PATH], returnUrl ? signInLink(returnUrl) : {})
    );
}

/** The sign-in page is for visitors. Someone who is signed in goes to where they wanted to go. */
export const noAuthGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.init();
  return (
    !auth.isAuthenticated() ||
    router.parseUrl(signInReturnUrl(route.queryParamMap.get('returnUrl'), route.fragment))
  );
};

/** Matches a route only for a signed-in person. */
export const signedInMatch: CanMatchFn = async () => {
  const auth = inject(AuthService);
  await auth.init();
  return auth.isAuthenticated();
};
