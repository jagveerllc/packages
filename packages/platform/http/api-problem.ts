import { HttpErrorResponse } from '@angular/common/http';
import type { ToastLink } from '@jagveerllc/platform/ui';

/** An RFC 9457 problem as the products send it, with account-center links for plan problems. */
export interface ApiProblem {
  /** The stable code: the server's `code` when it sends one, else its `type`. */
  type?: string;
  title?: string;
  detail?: string;
  status?: number;
  links?: Partial<Record<string, string>>;
}

/** The problem in an error response, or null when it has no stable code. */
export function asProblem(error: unknown): ApiProblem | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body = error.error as { type?: unknown; code?: unknown } | null;
  if (!body || typeof body !== 'object') return null;
  // `about:blank` is RFC 9457 for "nothing more than the status".
  const type = [body.code, body.type].find(
    (value): value is string => typeof value === 'string' && !!value && value !== 'about:blank'
  );
  return type ? { ...body, type } : null;
}

export function problemCode(error: unknown): string | null {
  return asProblem(error)?.type ?? null;
}

/** Only a 404 says that something doesn't exist. Offer a retry for every other failure. */
export function isNotFound(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}

/** For each problem type shown as a warning, the links it offers: a label and the key in the problem's `links`. */
export type ProblemLinkTable = Readonly<
  Record<string, readonly (readonly [label: string, key: string])[]>
>;

/** The workspace, plan and usage problems all products share. */
export function sharedProblemLinks(): ProblemLinkTable {
  const upgrade = [[$localize`Upgrade`, 'upgrade']] as const;
  const manage = $localize`Manage in your account`;
  return {
    'seat-limit': upgrade,
    'member-limit': upgrade,
    'limit-reached': upgrade,
    'feature-not-included': upgrade,
    'product-not-included': upgrade,
    'purchase-required': [[$localize`View purchase options`, 'upgrade']],
    'usage-limit': [[$localize`View usage`, 'usage'], ...upgrade],
    'handle-needed': [[$localize`Choose a handle`, 'welcome']],
    'profile-hidden': [[$localize`See why`, 'decisions']],
    'claim-stale': [[manage, 'account']],
    'managed-externally': [
      [manage, 'manageWorkspace'],
      [manage, 'createTeam'],
      [manage, 'account'],
    ],
  };
}

/**
 * The links the problem carries, in the table's order, each passed through `decorate`. Entries with the same label
 * are alternatives: the first one set wins.
 */
export function problemLinks(
  problem: ApiProblem,
  table: ProblemLinkTable = sharedProblemLinks(),
  decorate: (url: string) => string | null = (url) => url
): ToastLink[] {
  const links: ToastLink[] = [];
  const entries = problem.type && Object.hasOwn(table, problem.type) ? table[problem.type] : [];
  for (const [label, key] of entries) {
    if (links.some((link) => link.label === label)) continue;
    const url = problem.links?.[key];
    const href = url ? decorate(url) : null;
    if (href) links.push({ label, href });
  }
  return links;
}

/** What to say for a status when the server sent no words of its own. */
export interface StatusMessages {
  network: string;
  400: string;
  401: string;
  403: string;
  404: string;
  409: string;
  413: string;
  429: string;
  unavailable: string;
  504: string;
  server: string;
  other: string;
}

const statusMessages = (): StatusMessages => ({
  network: $localize`Can't reach the server. Check your connection and try again.`,
  400: $localize`Something in this request is not valid. Check it and try again.`,
  401: $localize`You are signed out. Please sign in again.`,
  403: $localize`You don't have permission to do this.`,
  404: $localize`This wasn't found. It may have been deleted or moved.`,
  409: $localize`Someone else changed this. Reload and try again.`,
  413: $localize`This is too large to send.`,
  429: $localize`Too many requests. Wait a moment and try again.`,
  unavailable: $localize`The server is unavailable. Try again later.`,
  504: $localize`The request timed out. Try again.`,
  server: $localize`Something went wrong on the server. Try again later.`,
  other: $localize`Something went wrong.`,
});

/**
 * What to tell the person: the problem's own words when the server sent some, else a message for the status.
 * `errorMessage(error, { other: 'The file could not be read.' })` for a failure that isn't the server's.
 */
export function errorMessage(error: unknown, words: Partial<StatusMessages> = {}): string {
  const messages = { ...statusMessages(), ...words };
  if (!(error instanceof HttpErrorResponse)) return messages.other;
  const { status } = error;
  // A status of 0 has no response: the body is the browser's own event or error.
  if (status === 0) return messages.network;
  const body: unknown = error.error;
  if (body && typeof body === 'object') {
    const { detail, message } = body as Record<string, unknown>;
    for (const value of [detail, message]) {
      if (typeof value === 'string' && value.trim()) return value;
    }
  }
  if (Object.hasOwn(messages, status)) return messages[status as 400];
  if (status === 502 || status === 503) return messages.unavailable;
  return status >= 500 ? messages.server : messages.other;
}
