import { Component, computed, inject, input } from '@angular/core';
import { type Preference, Preferences } from '@jagveerllc/platform/preferences';
import { Announcer } from '@jagveerllc/platform/ui';

export interface SettingOption {
  value: string | number | null;
  name: string;
  /** The language of the name, when it isn't the page's. */
  lang?: string;
}

let nextId = 0;

/**
 * A setting with a few answers, in a `card`. A change is saved at once:
 *
 * `<app-setting-select label="Story speed" [options]="speeds" [preference]="speed" />`
 */
@Component({
  selector: 'app-setting-select',
  host: { class: 'setting' },
  template: `
    <div class="min-w-0">
      <label class="text-sm font-medium text-fg" [for]="id">{{ label() }}</label>
      @if (hint(); as text) {
        <p class="text-xs text-fg-3" [id]="id + '-hint'">{{ text }}</p>
      }
    </div>
    <select
      #select
      class="select setting-control"
      [id]="id"
      [attr.aria-describedby]="hint() ? id + '-hint' : null"
      (change)="choose(select)"
      [attr.data-testid]="'setting-' + preference().key"
    >
      @for (option of options(); track option.value) {
        <option [value]="$index" [attr.lang]="option.lang" [selected]="option.value === value()">
          {{ option.name }}
        </option>
      }
    </select>
  `,
})
export class SettingSelect {
  private readonly preferences = inject(Preferences);
  private readonly announcer = inject(Announcer);

  readonly label = input.required<string>();
  readonly hint = input<string>();
  readonly options = input.required<readonly SettingOption[]>();
  readonly preference = input.required<Preference<any>>();
  protected readonly id = `setting-select-${++nextId}`;
  protected readonly value = computed(() => this.preferences.value(this.preference())());

  protected async choose(select: HTMLSelectElement): Promise<void> {
    const option = this.options()[Number(select.value)];
    if (await this.preferences.set(this.preference(), option.value)) {
      this.announcer.announce(savedWords(this.label(), option.name));
      return;
    }
    // The element keeps what was chosen, whatever the signal says.
    const kept = this.options().findIndex((o) => o.value === this.value());
    if (kept >= 0) select.value = String(kept);
  }
}

/** What a screen reader hears after a change. */
export const savedWords = (setting: string, value: string) =>
  $localize`${setting}:setting:: ${value}:value:. Saved.`;
