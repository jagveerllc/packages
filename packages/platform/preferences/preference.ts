import type { Theme } from '@jagveerllc/platform/config';

/**
 * Something about the app that a person decides for themselves, and that follows them to every browser. Declare it once,
 * next to what it changes, and read and change it with `Preferences`:
 *
 * `export const HIDDEN_KINDS = someOf('explore.hiddenKinds', KINDS);`
 */
export interface Preference<T> {
  /** The server keeps it under this name, for this app only: words in camel case, with dots between groups. */
  readonly key: string;
  /** What holds until the person decides. */
  readonly fallback: T;
  /** What was kept, checked: null when it is nothing that this version of the app knows. */
  readonly read: (kept: unknown) => T | null;
}

/** On or off. */
export function onOff(key: string, fallback: boolean): Preference<boolean> {
  return { key, fallback, read: (kept) => (typeof kept === 'boolean' ? kept : null) };
}

/** One of a few. The first one holds until the person decides, unless `fallback` says otherwise. */
export function oneOf<const T extends string | number>(
  key: string,
  options: readonly T[],
  fallback: NoInfer<T> = options[0]
): Preference<T> {
  return { key, fallback, read: (kept) => options.find((option) => option === kept) ?? null };
}

/** Any number of a few, none at first. */
export function someOf<const T extends string>(
  key: string,
  options: readonly T[]
): Preference<readonly T[]> {
  return {
    key,
    fallback: [],
    read: (kept) =>
      Array.isArray(kept) ? options.filter((option) => kept.includes(option)) : null,
  };
}

// The three below are the same in every app. Accounts knows them by these names.

/** Until the person decides, the instance does. */
export const THEME: Preference<Theme> = oneOf('theme', ['system', 'light', 'dark']);

/** A language tag such as `de`, or `en-GB` in an app that only has dates and numbers to change. Empty: the browser decides. */
export const LANGUAGE: Preference<string> = {
  key: 'language',
  fallback: '',
  read: (kept) =>
    typeof kept === 'string' && /^([a-z]{2,3}(-[a-z0-9]{2,8})*)?$/i.test(kept) ? kept : null,
};

/** Whether keys do something on their own, such as "?" or N. */
export const SINGLE_KEYS = onOff('singleKeys', true);
