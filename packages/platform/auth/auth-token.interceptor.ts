import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { from, switchMap } from 'rxjs';
import { AuthService } from './auth.service';
import { SESSION_REQUESTS, targetsHostApi } from './session-request';

/**
 * Attaches `Authorization: Bearer <token>` to same-origin `/api` requests of a
 * signed-in person. Never sends tokens to other origins.
 *
 * A signed-in user's request never goes out without its token: when the
 * session couldn't be renewed for now (the identity provider unreachable), it
 * fails as a network error, and the session is kept for the next try. Sent
 * without a token it would answer 401, which signs the user out.
 */
export const authTokenInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const sessionRequests = inject(SESSION_REQUESTS);

  if (req.headers.has('Authorization') || !targetsHostApi(req.url)) {
    return next(req);
  }

  // Renewal can pick up another tab's session while this request waits for its token.
  // Never dispatch an existing user's work as the new user. Startup has no subject yet: until the
  // stored session has been renewed (or found to be over) its user is provisional, and a request
  // made meanwhile goes out as whoever is signed in once startup ends (nobody, if the session ended).
  const subject = auth.loading() ? null : auth.userId();
  return from(auth.getAccessToken()).pipe(
    switchMap((token) => {
      if (subject && subject !== auth.userId()) {
        throw new Error('The signed-in account changed. Please try again.');
      }
      if (!token && auth.isAuthenticated()) {
        throw new HttpErrorResponse({
          status: 0,
          statusText: 'Session renewal failed',
          url: req.urlWithParams,
          error: new Error('The session could not be renewed right now. Please try again.'),
        });
      }
      if (!token) return next(req);
      const authenticated = req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
      sessionRequests.add(authenticated);
      return next(authenticated);
    })
  );
};
