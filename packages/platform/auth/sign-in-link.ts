import { signInReturnUrl } from './return-url';

/** A fragment can hold an invitation. Keep it after the hash where the server and referrer won't see it. */
export function signInLink(destination: string) {
  const path = signInReturnUrl(destination);
  const at = path.indexOf('#');
  return at < 0
    ? { queryParams: { returnUrl: path } }
    : { queryParams: { returnUrl: path.slice(0, at) }, fragment: path.slice(at + 1) };
}
