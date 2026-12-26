import { Component, booleanAttribute, input, output } from '@angular/core';

/**
 * What a page or a section shows when its data could not be loaded. Never show the empty state for that, and say
 * "not found" only for a 404 (`isNotFound` in `@jagveerllc/platform/http`).
 *
 * `<app-load-error message="Could not load the members." [busy]="loading()" (retry)="load()" />`
 */
@Component({
  selector: 'app-load-error',
  host: { class: 'block' },
  template: `
    <div
      role="alert"
      [class]="
        compact()
          ? 'notice notice-danger items-center'
          : 'card flex flex-col items-center gap-3 p-8 text-center'
      "
    >
      <div class="min-w-0 flex-1">
        <p [class.font-medium]="!compact()">{{ message() }}</p>
        @if (detail(); as text) {
          <p class="mt-1 text-sm break-words text-fg-2">{{ text }}</p>
        }
      </div>
      <button
        type="button"
        class="btn btn-secondary btn-sm"
        [disabled]="busy()"
        (click)="retry.emit()"
      >
        @if (busy()) {
          <span class="spinner spinner-sm" aria-hidden="true"></span>
        }
        <ng-container i18n>Try again</ng-container>
      </button>
    </div>
  `,
})
export class LoadErrorComponent {
  readonly message = input($localize`Could not load this.`);
  /** More about the cause, for example `errorMessage(error)` from `@jagveerllc/platform/http`. */
  readonly detail = input<string | null>(null);
  /** While the retry runs. */
  readonly busy = input(false, { transform: booleanAttribute });
  /** One line, for a section inside a page. */
  readonly compact = input(false, { transform: booleanAttribute });
  readonly retry = output<void>();
}
