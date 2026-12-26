/** The longest address name Accounts and the apps accept. */
export const MAX_SLUG_LENGTH = 80;

/** Lower-case letters and digits with single hyphens between them. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** An address name from a title: "Space Rocks!" becomes `space-rocks`. Empty when nothing usable is left. */
export function slugify(text: string, maxLength = MAX_SLUG_LENGTH): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, maxLength)
    .replace(/-$/, '');
}
