import { DOCUMENT, InjectionToken, inject } from '@angular/core';
import type { HttpRequest } from '@angular/common/http';

/** Track the request clone only, never its credentials or a mutable caller-owned context. */
export const SESSION_REQUESTS = new InjectionToken<WeakSet<HttpRequest<unknown>>>(
  'SESSION_REQUESTS',
  {
    providedIn: 'root',
    factory: () => new WeakSet<HttpRequest<unknown>>(),
  }
);

/** Whether a request goes to this app's own API. Call it in an injection context. */
export function targetsHostApi(url: string): boolean {
  const doc = inject(DOCUMENT);
  if (!doc.location) return false;
  return isSameOriginApiRequest(url, { href: doc.baseURI, origin: doc.location.origin });
}

/** Whether an absolute or root-relative URL is this app's own API. The authority and whole path segments count. */
function isSameOriginApiRequest(url: string, base: Pick<Location, 'href' | 'origin'>): boolean {
  // Only root-relative or absolute URLs have the same resolution independently of route depth.
  if (!(url.startsWith('/') || /^https?:\/\//i.test(url))) return false;
  try {
    const target = new URL(url, base.href);
    return (
      ['http:', 'https:'].includes(target.protocol) &&
      target.origin === base.origin &&
      !target.username &&
      !target.password &&
      (target.pathname === '/api' || target.pathname.startsWith('/api/'))
    );
  } catch {
    return false;
  }
}
