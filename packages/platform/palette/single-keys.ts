import { DOCUMENT, Injectable, inject } from '@angular/core';
import { Preferences, SINGLE_KEYS } from '@jagveerllc/platform/preferences';
import { takesText } from './shortcuts';

/**
 * Keys that do something on their own, such as "?" or N. Someone who speaks to the computer, or whose hand slips, sets
 * them off by accident, so the settings and the list of shortcuts have a switch that turns off all of them.
 *
 * An app reads its own through {@link pressed}, which knows the switch:
 * `switch (this.singleKeys.pressed(event)) { case 'n': … }`
 */
@Injectable({ providedIn: 'root' })
export class SingleKeys {
  private readonly document = inject(DOCUMENT);
  private readonly preferences = inject(Preferences);
  readonly on = this.preferences.value(SINGLE_KEYS);

  turn(on: boolean): void {
    void this.preferences.set(SINGLE_KEYS, on);
  }

  /**
   * The key of a `keydown`, a letter in lower case. Null when it isn't a shortcut: they are turned off, the key is part of a
   * longer one or of a text, a dialog is open, or something else took it.
   */
  pressed(event: KeyboardEvent): string | null {
    const free =
      this.on() &&
      event.key.length === 1 &&
      !(event.ctrlKey || event.metaKey || event.altKey) &&
      !(event.defaultPrevented || event.isComposing) &&
      !takesText(event.target) &&
      !this.document.querySelector('[aria-modal="true"]');
    return free ? event.key.toLowerCase() : null;
  }
}
