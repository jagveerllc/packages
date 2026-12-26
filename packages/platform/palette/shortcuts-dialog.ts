import { Component, inject, input, output } from '@angular/core';
import { Dialog } from '@jagveerllc/platform/ui';
import {
  type ShortcutGroup,
  chordKeys,
  chordWords,
  isApplePlatform,
  platformNote,
} from './shortcuts';
import { SingleKeys } from './single-keys';

/**
 * The keyboard shortcuts: what "?" shows. The keys are those of the person's own keyboard, and a screen reader hears
 * them in words. `<app-command-palette [shortcuts]>` shows it, so an app only lists its shortcuts. The switch for
 * {@link SingleKeys} is here too.
 */
@Component({
  selector: 'app-shortcuts-dialog',
  imports: [Dialog],
  template: `
    <app-dialog
      heading="Keyboard shortcuts"
      i18n-heading
      panelClass="sm:max-w-2xl"
      testId="shortcuts-dialog"
      (closed)="closed.emit()"
    >
      <!-- It scrolls, so the keyboard has to reach it. The switch below would have the focus otherwise, and a space would turn it off. -->
      <div
        class="dialog-body grid gap-6 sm:grid-cols-2"
        tabindex="0"
        autofocus
        role="region"
        aria-label="Shortcuts"
        i18n-aria-label
      >
        @for (group of groups(); track group.title) {
          <section [attr.aria-labelledby]="'shortcuts-' + $index">
            <h3 class="eyebrow mb-2" [id]="'shortcuts-' + $index">{{ group.title }}</h3>
            <dl class="space-y-2 text-sm">
              @for (shortcut of group.shortcuts; track shortcut.label) {
                <div class="flex items-start justify-between gap-4">
                  <dt class="min-w-0 text-fg-2">
                    {{ shortcut.label }}
                    @if (shortcut.note; as note) {
                      <span class="mt-0.5 block text-xs text-fg-3">{{
                        platformNote(note, apple)
                      }}</span>
                    }
                  </dt>
                  <dd class="flex max-w-[60%] shrink-0 flex-wrap justify-end gap-1">
                    @for (chord of shortcut.chords; track chord) {
                      @if ($index > 0) {
                        <span class="text-xs text-fg-3" aria-hidden="true">/</span>
                      }
                      <span
                        class="inline-flex items-center gap-0.5"
                        role="img"
                        [attr.aria-label]="chordWords(chord, apple)"
                      >
                        @for (key of chordKeys(chord, apple); track $index) {
                          <kbd class="kbd" aria-hidden="true">{{ key }}</kbd>
                        }
                      </span>
                    }
                  </dd>
                </div>
              }
            </dl>
          </section>
        }
      </div>
      <label class="dialog-footer flex-nowrap items-start justify-start gap-2.5 text-sm">
        <input
          class="checkbox mt-0.5"
          type="checkbox"
          [checked]="singleKeys.on()"
          (change)="singleKeys.turn($any($event.target).checked)"
          aria-describedby="single-keys-hint"
          data-testid="single-keys"
        />
        <span>
          <ng-container i18n>Use shortcuts of a single key</ng-container>
          <span class="block text-xs text-fg-3" id="single-keys-hint" i18n
            >Such as “?”. Turn them off if you control this device by voice or press keys by
            accident.</span
          >
        </span>
      </label>
    </app-dialog>
  `,
})
export class ShortcutsDialog {
  readonly groups = input.required<readonly ShortcutGroup[]>();
  readonly closed = output<void>();

  protected readonly singleKeys = inject(SingleKeys);
  protected readonly apple = isApplePlatform();
  protected readonly chordKeys = chordKeys;
  protected readonly chordWords = chordWords;
  protected readonly platformNote = platformNote;
}
