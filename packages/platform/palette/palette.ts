import { Injectable, signal } from '@angular/core';
import type { Params } from '@angular/router';
import type { ObservableInput } from 'rxjs';

/** One line of the palette: a page or a record it opens, or something it does. */
export interface PaletteItem {
  /** Unique in the whole list, such as `document:42`. */
  key: string;
  label: string;
  /** Quieter, at the end of the line: where it is, what it says, a shortcut. */
  detail?: string | null;
  /** The path of an outline icon on a 24 by 24 grid. */
  icon?: string;
  /** Where it leads. */
  link?: string | readonly unknown[];
  queryParams?: Params;
  /** What it does, in place of a `link`. Runs once the palette is gone, so it can open a dialog. */
  run?: () => void;
}

export interface PaletteGroup {
  name: string;
  items: readonly PaletteItem[];
  /** After the pages and the other workspaces, not before them. */
  last?: boolean;
}

/** What the app adds to the pages and workspaces that the palette finds on its own. `T` has a member per question to the server. */
export interface PaletteSource<T extends object = object> {
  /**
   * The groups for this text, or what an empty box shows for `''`. It may read signals: the list follows them.
   * `found` has the answers of `find` for this very text, and is null until they are there. `rankBy` sorts what is in
   * the page already.
   */
  groups(query: string, found: Partial<T> | null): readonly PaletteGroup[];
  /**
   * What to ask the server, from two characters on and when typing pauses: a request per member of `T`. One that fails
   * is missing in `found`, and the box says so. Pass `inlineErrors()`, or a toast says it too.
   */
  find?(query: string): { [Part in keyof T]: ObservableInput<T[Part]> };
  /** The palette opened: time to load what `groups` reads. */
  opened?(): void;
}

/** Opens the palette and the list of keyboard shortcuts, from a button, a page or a key. */
@Injectable({ providedIn: 'root' })
export class Palette {
  private readonly _view = signal<'palette' | 'shortcuts' | null>(null);
  private readonly _text = signal('');

  readonly view = this._view.asReadonly();
  /** What the box starts with. */
  readonly text = this._text.asReadonly();

  open(text = ''): void {
    this._text.set(text);
    this._view.set('palette');
  }

  showShortcuts(): void {
    this._view.set('shortcuts');
  }

  close(): void {
    this._view.set(null);
  }
}
