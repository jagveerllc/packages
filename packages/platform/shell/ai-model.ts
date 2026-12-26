import { Component, Injectable, computed, inject, input } from '@angular/core';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { type Preference, Preferences } from '@jagveerllc/platform/preferences';

/** A model the server offers: `settings.ai.models` of its configuration, the default first. None: AI is off. */
export interface AiModel {
  id: string;
  name: string;
  /** How much more a request counts than with a plain model. */
  usageMultiplier: number;
  default?: boolean;
}

/** "Neon (2x usage)": the name, and how much more it counts when that is more than 1x. */
export function modelLabel(model: AiModel): string {
  if (model.usageMultiplier <= 1) return model.name;
  const times = Math.round(model.usageMultiplier * 100) / 100;
  return $localize`${model.name}:model: (${times}:times:x usage)`;
}

/**
 * The model this person's requests use: the server's default, unless they picked another one. A pick that the server no
 * longer offers doesn't count.
 */
@Injectable({ providedIn: 'root' })
export class AiModelChoice {
  private readonly preferences = inject(Preferences);
  readonly models: readonly AiModel[] =
    (inject(PLATFORM_CONFIG).settings as { ai?: { models?: readonly AiModel[] } } | null)?.ai
      ?.models ?? [];
  private readonly standard = (this.models.find((m) => m.default) ?? this.models[0])?.id ?? null;
  /** For a setting of the app: its settings page has it. */
  readonly preference: Preference<string | null> = {
    key: 'aiModel',
    fallback: this.standard,
    read: (kept) => this.models.find((m) => m.id === kept)?.id ?? null,
  };

  /** The model in use, or null when the server has none. */
  readonly selected = this.preferences.value(this.preference);
  /** What to send with a request: null means the server's default. */
  readonly requested = computed(() => (this.selected() === this.standard ? null : this.selected()));

  choose(id: string): void {
    if (this.preference.read(id)) void this.preferences.set(this.preference, id);
  }
}

let nextId = 0;

/** The model next to a question's Send button. It shows only when there is something to choose. */
@Component({
  selector: 'app-model-select',
  host: { class: 'contents' },
  template: `
    @if (choice.models.length > 1) {
      <label class="sr-only" [for]="id" i18n>Model</label>
      <select
        #select
        [id]="id"
        class="select w-auto max-w-[60%]"
        [disabled]="disabled()"
        (change)="choice.choose(select.value)"
        data-testid="ai-model"
      >
        @for (model of choice.models; track model.id) {
          <option [value]="model.id" [selected]="model.id === choice.selected()">
            {{ label(model) }}
          </option>
        }
      </select>
    }
  `,
})
export class ModelSelect {
  protected readonly choice = inject(AiModelChoice);
  readonly disabled = input(false);
  protected readonly id = `ai-model-${++nextId}`;
  protected readonly label = modelLabel;
}
