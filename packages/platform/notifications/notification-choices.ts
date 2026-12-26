import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { Announcer, LoadErrorComponent } from '@jagveerllc/platform/ui';
import { finalize } from 'rxjs';
import { notificationWords } from './words';

const PATH = '/api/notifications/choices';

/** One kind of notification, as the server answers it. */
interface Choice {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | null;
  readonly value: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

/**
 * What a person hears about in the app, for each kind of notification. Every change is saved at once. The server says
 * which kinds and options there are.
 */
@Component({
  selector: 'app-notification-choices',
  imports: [LoadErrorComponent],
  host: { class: 'block' },
  template: `
    @if (error(); as text) {
      <app-load-error
        compact
        [message]="words.choicesFailed"
        [detail]="text"
        [busy]="loading()"
        (retry)="load()"
      />
    } @else if (loading()) {
      <div class="space-y-3" aria-busy="true">
        <div class="skeleton h-9 w-full"></div>
        <div class="skeleton h-9 w-full"></div>
      </div>
    } @else {
      @for (choice of choices(); track choice.id) {
        <div class="setting">
          <div class="min-w-0">
            <label class="text-sm font-medium text-fg" [for]="'notify-' + choice.id">{{
              choice.label
            }}</label>
            @if (choice.hint; as hint) {
              <p class="text-xs text-fg-3" [id]="'notify-hint-' + choice.id">{{ hint }}</p>
            }
          </div>
          <select
            class="select setting-control"
            [id]="'notify-' + choice.id"
            [attr.aria-describedby]="choice.hint ? 'notify-hint-' + choice.id : null"
            (change)="change(choice, $any($event.target))"
          >
            @for (option of choice.options; track option.id) {
              <option [value]="option.id" [selected]="option.id === choice.value">
                {{ option.label }}
              </option>
            }
          </select>
        </div>
      }
      @if (failed(); as text) {
        <p class="field-error mt-3" role="alert">{{ text }}</p>
      }
    }
  `,
})
export class NotificationChoices {
  private readonly http = inject(HttpClient);
  private readonly announcer = inject(Announcer);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly words = notificationWords();
  protected readonly choices = signal<readonly Choice[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  /** Why the last change wasn't saved. */
  protected readonly failed = signal('');

  constructor() {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.http
      .get<{ items: Choice[] }>(PATH, inlineErrors())
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ items }) => {
          this.error.set('');
          this.choices.set(items);
        },
        error: (error: unknown) => this.error.set(errorMessage(error)),
      });
  }

  protected change(choice: Choice, select: HTMLSelectElement): void {
    const value = select.value;
    this.failed.set('');
    this.http.put(`${PATH}/${encodeURIComponent(choice.id)}`, { value }, inlineErrors()).subscribe({
      next: () => {
        this.choices.update((all) => all.map((c) => (c.id === choice.id ? { ...c, value } : c)));
        const label = choice.options.find((option) => option.id === value)!.label;
        this.announcer.announce(this.words.saved(choice.label, label));
      },
      error: (error: unknown) => {
        // What is still stored, unless they went on to choose again.
        if (select.value === value) select.value = choice.value;
        this.failed.set(errorMessage(error));
      },
    });
  }
}
