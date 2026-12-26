import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { SESSION_REQUESTS, targetsHostApi } from './session-request';
import { AuthService } from './auth.service';

/**
 * Handles 401 Unauthorized from the API: the session has expired or been
 * revoked, so tell the user and clear the stale session locally. It doesn't
 * end the session at the identity provider: if the server rejects every
 * token (for example an audience mismatch), signing out at the IdP and back
 * in would only loop.
 *
 * Does nothing when nobody was signed in (public endpoints), when the token has
 * been renewed since the request went out, or when a sign-out is already under
 * way (several requests failing at once show one toast).
 */
export const authErrorInterceptor: HttpInterceptorFn = (req, next) => {
  if (
    !targetsHostApi(req.url) ||
    (req.headers.has('Authorization') && !inject(SESSION_REQUESTS).has(req))
  ) {
    return next(req);
  }
  const auth = inject(AuthService);
  const router = inject(Router);

  const subject = auth.userId();
  return next(req).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        subject === auth.userId() &&
        auth.isAuthenticated()
      ) {
        const token = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? null;
        void auth.sessionRejected(token, router.url);
      }
      return throwError(() => error);
    })
  );
};
