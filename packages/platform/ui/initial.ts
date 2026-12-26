/** Splits text into what a person sees as characters; code points where the browser can't. */
const GRAPHEMES =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/**
 * The first character of `text` as a person sees it, in upper case: a whole emoji, flag or accented letter, never
 * half of one (as `charAt(0)` gives for anything outside the Basic Multilingual Plane). Empty when `text` is blank.
 */
export function firstCharacter(text: string | null | undefined): string {
  const trimmed = (text ?? '').trim();
  const first = GRAPHEMES
    ? GRAPHEMES.segment(trimmed)[Symbol.iterator]().next().value?.segment
    : Array.from(trimmed)[0];
  return first?.toUpperCase() ?? '';
}

/** The letter on a name's avatar or badge: its first character after the `@` of a handle, or `?` when there is none. */
export function initial(name: string | null | undefined): string {
  return firstCharacter(name?.trim().replace(/^@/, '')) || '?';
}
