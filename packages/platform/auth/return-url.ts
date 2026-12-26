/**
 * Returns `url` if it is an in-app path, otherwise `/`.
 *
 * Return URLs travel through query strings and IdP state, so they are
 * untrusted: absolute and protocol-relative URLs would be open redirects.
 */
export function safeReturnUrl(url: string | null | undefined): string {
  if (
    typeof url !== 'string' ||
    /[\t\n\r]/.test(url) ||
    !url.startsWith('/') ||
    url.startsWith('//') ||
    url.startsWith('/\\')
  ) {
    return '/';
  }
  return url;
}

/** A local destination after sign-in, excluding sign-in and the callback itself. */
export function signInReturnUrl(url: string | null | undefined, fragment?: string | null): string {
  const path = safeReturnUrl(url && fragment ? url + '#' + fragment : url);
  return /^\/(?:signin|auth\/callback)(?:[/?;#]|$)/i.test(path) ? '/' : path;
}
