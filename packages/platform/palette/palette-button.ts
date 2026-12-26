import { Component, inject, input } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { Palette } from './palette';
import { chordKeys, isApplePlatform } from './shortcuts';
import { paletteWords } from './words';

/** Opens the palette from the app bar, for everyone who doesn't use the key: `<app-palette-button appbarTools />`. */
@Component({
  selector: 'app-palette-button',
  template: `
    @if (auth.isAuthenticated()) {
      <button
        type="button"
        class="btn btn-ghost btn-icon"
        aria-haspopup="dialog"
        [attr.aria-label]="words.title"
        [title]="words.title + ' (' + keys + ')'"
        (click)="palette.open()"
        data-testid="open-palette"
      >
        <svg
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
          />
        </svg>
      </button>
    }
  `,
})
export class PaletteButton {
  protected readonly palette = inject(Palette);
  protected readonly auth = inject(AuthService);
  protected readonly words = paletteWords();

  protected readonly keys = chordKeys('Mod+K', isApplePlatform()).join(' ');
}
