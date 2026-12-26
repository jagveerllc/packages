/** One line of the shortcuts dialog. A chord is its keys joined by `+`: `Mod+Alt+M`, where `Mod` is ⌘ on a Mac and Ctrl elsewhere. */
export interface Shortcut {
  /** What it does. */
  label: string;
  /** The chords that do it, each on its own. */
  chords: readonly string[];
  /** When it works, if not everywhere. */
  note?: string;
}

export interface ShortcutGroup {
  title: string;
  shortcuts: readonly Shortcut[];
}

/** The shortcuts that every app with the palette has. An app puts its own groups after them. */
export const paletteShortcuts = (): readonly ShortcutGroup[] => [
  {
    title: $localize`Anywhere`,
    shortcuts: [
      { label: $localize`Search and commands`, chords: ['Mod+K'] },
      {
        label: $localize`Keyboard shortcuts`,
        chords: ['?'],
        note: $localize`Outside text fields, or in an empty search.`,
      },
      { label: $localize`Close a dialog or menu`, chords: ['Escape'] },
    ],
  },
  {
    title: $localize`Search and commands`,
    shortcuts: [
      { label: $localize`Next or previous result`, chords: ['ArrowDown', 'ArrowUp'] },
      { label: $localize`Open the result`, chords: ['Enter'] },
    ],
  },
];

/** Whether this is a Mac (or an iPad or iPhone with a keyboard): ⌘ and ⌥ instead of Ctrl and Alt. */
export function isApplePlatform(
  nav: Pick<Navigator, 'platform' | 'userAgent'> | undefined = globalThis.navigator
): boolean {
  if (!nav) return false;
  const platform =
    (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    nav.platform ||
    nav.userAgent ||
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

type Keys = Record<string, string>;
/** What is on the keys: Strg on a German keyboard. */
const printed = (apple: boolean): Keys => ({
  ...(apple ? { Mod: '⌘', Alt: '⌥', Shift: '⇧' } : { Mod: $localize`Ctrl` }),
  ArrowDown: '↓',
  ArrowUp: '↑',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: $localize`Esc`,
  Enter: $localize`Enter`,
});
/** What a screen reader says (`aria-keyshortcuts` names). */
const spoken = (apple: boolean): Keys => ({
  Mod: apple ? $localize`Command` : $localize`Control`,
  Alt: apple ? $localize`Option` : 'Alt',
  Shift: $localize`Shift`,
  Enter: $localize`Enter`,
  ArrowDown: $localize`Down arrow`,
  ArrowUp: $localize`Up arrow`,
  '?': $localize`Question mark`,
  '/': $localize`Slash`,
  '@': $localize`At sign`,
  ':': $localize`Colon`,
});

/** A chord's keys as shown, one `<kbd>` each: `Mod+Alt+M` is ⌘ ⌥ M on a Mac and Ctrl Alt M elsewhere. */
export function chordKeys(chord: string, apple: boolean): string[] {
  const keys = chord === '+' ? ['+'] : chord.split('+');
  const names = printed(apple);
  return keys.map((key) => names[key] ?? key);
}

/** A chord in words, for screen readers: "Command Alt M", "Control K", "Question mark". */
export function chordWords(chord: string, apple: boolean): string {
  const words = spoken(apple);
  return chord
    .split('+')
    .map((key) => words[key] ?? key)
    .join(' ');
}

/** The note with Mod spelled for this platform. */
export function platformNote(note: string, apple: boolean): string {
  return note
    .replace(/Mod\+/g, apple ? '⌘' : `${printed(apple)['Mod']}+`)
    .replace(/Alt\+/g, apple ? '⌥' : 'Alt+');
}

/** Mod+K, the palette's key: ⌘K on a Mac (Ctrl+K deletes to the line's end in its text fields), Ctrl+K elsewhere. */
export function isPaletteKey(event: KeyboardEvent, apple: boolean): boolean {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
}

/** A text field, a select or editable content (the editor), where a typed character is text. */
export function takesText(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  if (
    element.isContentEditable ||
    element.closest('[contenteditable]:not([contenteditable="false"])')
  )
    return true;
  const field = element.closest('input, textarea, select');
  if (!field) return false;
  if (field.tagName !== 'INPUT') return true;
  const type = (field as HTMLInputElement).type;
  return ![
    'button',
    'checkbox',
    'radio',
    'submit',
    'reset',
    'range',
    'color',
    'file',
    'image',
  ].includes(type);
}
