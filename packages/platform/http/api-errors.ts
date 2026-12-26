import {
  HttpContext,
  HttpContextToken,
  HttpErrorResponse,
  type HttpInterceptorFn,
  type HttpRequest,
} from '@angular/common/http';
import { EnvironmentInjector, InjectionToken, inject, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { type Observable, catchError, from, retry, switchMap, throwError, timer } from 'rxjs';
import { AuthService, targetsHostApi } from '@jagveerllc/platform/auth';
import { ToastService, UnsavedChanges } from '@jagveerllc/platform/ui';
import {
  type ApiProblem,
  type ProblemLinkTable,
  type StatusMessages,
  asProblem,
  errorMessage,
  problemLinks,
  sharedProblemLinks,
} from './api-problem';

/** Whether the page shows a request's failure itself, so that no toast repeats it. Set it with {@link inlineErrors}. */
export const SKIP_ERROR_TOAST = new HttpContextToken<boolean>(() => false);

/** `http.get(url, inlineErrors())`: the page shows this request's failure. Plan problems still offer their links. */
export function inlineErrors(context = new HttpContext()): { context: HttpContext } {
  return { context: context.set(SKIP_ERROR_TOAST, true) };
}

/** The parts of an app's workspace service the interceptor needs. */
export interface ApiErrorWorkspaces {
  /** Adds the account center's parameters to a problem's link; null hides the link. */
  accountLink?(url: string): string | null;
  /** Forgets everything of the signed-in account. */
  clear?(): void;
  /** The access token doesn't have the account's workspaces yet. {@link home} waits for them. */
  markNotReady?(): void;
  /** The page that opens a workspace. Default `/`. */
  readonly home?: string;
}

export interface ApiErrorOptions {
  /** Resolved when needed, in an injection context: the service's own requests come through here too. */
  workspaces?: () => ApiErrorWorkspaces;
  /** Product problem types and their links, added to the shared {@link sharedProblemLinks}. A function is read per error. */
  links?: ProblemLinkTable | (() => ProblemLinkTable);
  /** Other words. A function is read per error. */
  messages?: Partial<StatusMessages> | (() => Partial<StatusMessages>);
  /** Where a deleted account's person goes. Default `/`. */
  accountDeletedUrl?: string;
  /**
   * Handles a product's own problem type, in an injection context. Return true when nothing else should happen.
   */
  handle?: (problem: ApiProblem, request: HttpRequest<unknown>) => boolean;
}

export const API_ERROR_OPTIONS = new InjectionToken<ApiErrorOptions>('API_ERROR_OPTIONS', {
  providedIn: 'root',
  factory: () => ({}),
});

const MAX_RETRIES = 2;
const FIRST_RETRY_MS = 1000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const WARNING_MS = 6000;

/**
 * Handles API errors in one place. Requests to other origins pass through untouched.
 * - A read (GET, HEAD, OPTIONS) that fails with a 5xx is sent twice more, 1 s and then 2 s later.
 * - Plan, workspace and usage problems are warnings with their account-center links, even when the page shows the
 *   error itself: the page has no such link.
 * - Every other failure is one error toast, unless the page shows it ({@link inlineErrors}).
 * - 403 `account-deleted` signs out. `account-not-ready` goes to the workspaces' home, which waits for them.
 * - 401s belong to `authErrorInterceptor`, apart from a change that somebody who is signed out tries to save.
 */
export const apiErrorInterceptor: HttpInterceptorFn = (req, next) => {
  if (!targetsHostApi(req.url)) return next(req);
  const injector = inject(EnvironmentInjector);
  const auth = inject(AuthService);
  const subject = auth.userId();

  return next(req).pipe(
    catchError((error: unknown) =>
      error instanceof HttpErrorResponse && isUnread(error.error)
        ? from(withJsonBody(error)).pipe(switchMap((parsed) => throwError(() => parsed)))
        : throwError(() => error)
    ),
    retry({ count: MAX_RETRIES, delay: (error, attempt) => retryDelay(req, error, attempt) }),
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse) {
        // No query string or problem body: they can hold what people wrote.
        console.error(`[HTTP] ${req.method} ${req.url.split('?', 1)[0]} failed`, error.status);
        // The session ended, and they stayed on a page with unsaved work.
        const lost = !auth.isAuthenticated() && !SAFE_METHODS.has(req.method.toUpperCase());
        // The previous account's late failure is not the new one's business.
        if ((error.status !== 401 || lost) && (subject === null || subject === auth.userId())) {
          runInInjectionContext(injector, () => report(req, error));
        }
      }
      return throwError(() => error);
    })
  );
};

function report(req: HttpRequest<unknown>, error: HttpErrorResponse): void {
  const options = inject(API_ERROR_OPTIONS);
  const toast = inject(ToastService);
  const router = inject(Router);
  const auth = inject(AuthService);
  const problem = asProblem(error);
  const code = problem?.type;

  if (code === 'account-deleted' && error.status === 403) {
    options.workspaces?.().clear?.();
    if (auth.isAuthenticated() && !auth.signingOut()) {
      toast.warning($localize`This account was deleted. You have been signed out.`);
      const redirectTo = options.accountDeletedUrl;
      // Nothing can be saved any more, so nobody is asked about it.
      inject(UnsavedChanges).forget();
      void auth.logout({ endSession: false, ...(redirectTo ? { redirectTo } : {}) });
    }
    return;
  }
  if (problem && options.handle?.(problem, req)) return;
  if (code === 'account-not-ready') {
    // Every page's guards load the person first. Going home from here would run those guards again, over and over.
    const path = new URL(req.url, 'http://app.invalid').pathname;
    if (req.method === 'GET' && ['/api/me', '/api/auth/me'].includes(path)) return;
    // The workspace list decides for itself what to show.
    if (req.method === 'GET' && path.endsWith('/workspaces')) return;
    const workspaces = options.workspaces?.();
    workspaces?.markNotReady?.();
    const home = workspaces?.home ?? '/';
    // The page that is open or about to open, such as an invitation. It opens again once the account is ready.
    const asked = router.currentNavigation()?.extractedUrl.toString() ?? router.url;
    if (asked.split(/[?#;]/, 1)[0] !== home)
      void router.navigate([home], { queryParams: { returnUrl: asked } });
    return;
  }

  const inline = req.context.get(SKIP_ERROR_TOAST);
  const message = errorMessage(error, read(options.messages));
  const table = { ...sharedProblemLinks(), ...read(options.links) };
  if (problem && code && Object.hasOwn(table, code)) {
    const workspaces = options.workspaces?.();
    const links = problemLinks(problem, table, (url) =>
      workspaces?.accountLink ? workspaces.accountLink(url) : url
    );
    if (links.length > 0 || !inline) toast.warning(message, WARNING_MS, links);
  } else if (!inline && error.status === 401) {
    // It opens in a new tab. This page has the session too then, and can save.
    toast.warning(message, WARNING_MS, [{ label: $localize`Sign in`, href: '/signin' }]);
  } else if (!inline) {
    toast.error(message);
  }
}

function read<T>(value: T | (() => T) | undefined): T | undefined {
  return typeof value === 'function' ? (value as () => T)() : value;
}

function retryDelay(
  req: HttpRequest<unknown>,
  error: unknown,
  attempt: number
): Observable<unknown> {
  if (
    SAFE_METHODS.has(req.method.toUpperCase()) &&
    error instanceof HttpErrorResponse &&
    error.status >= 500
  ) {
    return timer(FIRST_RETRY_MS * 2 ** (attempt - 1));
  }
  return throwError(() => error);
}

/**
 * Text, a `Blob` or an `ArrayBuffer`, by its tag: a sandboxed page's or a test's own class isn't this window's.
 */
function isUnread(body: unknown): boolean {
  return /^\[object (String|Blob|File|ArrayBuffer)\]$/.test(Object.prototype.toString.call(body));
}

/** The error with its body parsed, when a request for text or bytes was answered with a JSON problem. */
async function withJsonBody(error: HttpErrorResponse): Promise<HttpErrorResponse> {
  if (!/json/i.test(error.headers.get('Content-Type') ?? (error.error as Blob).type)) return error;
  try {
    return new HttpErrorResponse({
      error: JSON.parse(await readText(new Blob([error.error as BlobPart]))) as unknown,
      headers: error.headers,
      status: error.status,
      statusText: error.statusText,
      url: error.url ?? undefined,
    });
  } catch {
    return error;
  }
}

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the response.'));
    reader.readAsText(blob);
  });
}
