import { Component, computed, inject, input } from '@angular/core';
import { type Preference, Preferences } from '@jagveerllc/platform/preferences';
import { Announcer } from '@jagveerllc/platform/ui';
import { savedWords } from './setting-select';

let nextId = 0;

/**
 * A setting that is on or off, in a `card`. A change is saved at once:
 *
 * `<app-setting-switch label="Sound in Explore" [preference]="sound" />`
 */
@Component({
  selector: 'app-setting-switch',
  host: { class: 'setting setting-inline' },
  template: `
    <div class="min-w-0">
      <label class="text-sm font-medium text-fg" [for]="id">{{ label() }}</label>
      @if (hint(); as text) {
        <p class="text-xs text-fg-3" [id]="id + '-hint'">{{ text }}</p>
      }
    </div>
    <input
      #box
      type="checkbox"
      role="switch"
      class="switch"
      [id]="id"
      [checked]="on()"
      [attr.aria-describedby]="hint() ? id + '-hint' : null"
      (change)="turn(box)"
      [attr.data-testid]="'setting-' + preference().key"
    />
  `,
})
export class SettingSwitch {
  private readonly preferences = inject(Preferences);
  private readonly announcer = inject(Announcer);

  readonly label = input.required<string>();
  readonly hint = input<string>();
  readonly preference = input.required<Preference<boolean>>();
  protected readonly id = `setting-switch-${++nextId}`;
  protected readonly on = computed(() => this.preferences.value(this.preference())());

  protected async turn(box: HTMLInputElement): Promise<void> {
    const on = box.checked;
    if (await this.preferences.set(this.preference(), on)) {
      this.announcer.announce(savedWords(this.label(), on ? $localize`On` : $localize`Off`));
    } else {
      // The element keeps what was chosen, whatever the signal says.
      box.checked = this.on();
    }
  }
}
