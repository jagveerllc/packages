import { Component, InjectionToken, booleanAttribute, inject, input, output } from '@angular/core';
import { DialogFocusDirective } from './dialog-focus.directive';

/** Counters belong to the app's injector, so that each page made on a server starts from the same IDs. */
export const NEXT_DIALOG_ID = new InjectionToken<() => number>('NEXT_DIALOG_ID', {
  providedIn: 'root',
  factory: () => {
    let next = 0;
    return () => ++next;
  },
});

/**
 * The frame of a dialog: the backdrop, the heading that names it, the button that closes it, and the focus. The page
 * shows it with `@if` and removes it on `closed`:
 *
 * ```html
 * <app-dialog heading="New project" (closed)="creating.set(false)">
 *   <form class="contents" (submit)="…">
 *     <div class="dialog-body">…</div>
 *     <div class="dialog-footer">…</div>
 *   </form>
 * </app-dialog>
 * ```
 *
 * Escape, the button and a click outside close it. Once the person has changed a field, a click outside doesn't. To
 * ask before something happens, use `ConfirmService` or `<app-confirm-dialog>`.
 */
@Component({
  selector: 'app-dialog',
  imports: [DialogFocusDirective],
  host: { class: 'contents' },
  template: `
    <div
      class="dialog-backdrop"
      (mousedown)="pressedInside = $event.target !== $event.currentTarget"
      (click)="clicked($event)"
    >
      <div
        appDialogFocus
        (escaped)="close()"
        (input)="edited = true"
        class="dialog"
        [class]="panelClass()"
        role="dialog"
        aria-modal="true"
        [attr.aria-labelledby]="id"
        [attr.aria-describedby]="detail() ? id + '-detail' : null"
        [attr.data-testid]="testId()"
      >
        <div class="dialog-header">
          <div class="min-w-0 wrap-anywhere">
            <h2 class="dialog-title line-clamp-3" [id]="id">{{ heading() }}</h2>
            @if (detail(); as text) {
              <p class="mt-1 text-sm text-fg-2" [id]="id + '-detail'">{{ text }}</p>
            }
          </div>
          @if (closable()) {
            <button
              type="button"
              class="btn btn-ghost btn-icon btn-sm -mt-1 -mr-2"
              aria-label="Close"
              i18n-aria-label
              [disabled]="busy()"
              (click)="close()"
              data-testid="close-dialog"
            >
              <svg
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="1.6"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          }
        </div>
        <ng-content />
      </div>
    </div>
  `,
})
export class Dialog {
  readonly heading = input.required<string>();
  /** A sentence below the heading. */
  readonly detail = input<string | null>();
  /** Such as `max-w-2xl` for a wider one. */
  readonly panelClass = input('');
  /** While what the person asked for runs: it can't be closed. */
  readonly busy = input(false, { transform: booleanAttribute });
  /** False when only a button inside may close it, because what it shows can't be seen again. */
  readonly closable = input(true, { transform: booleanAttribute });
  readonly testId = input<string | null>(null);
  readonly closed = output<void>();

  protected readonly id = `dialog-${inject(NEXT_DIALOG_ID)()}`;
  protected pressedInside = false;
  protected edited = false;

  protected close(): void {
    if (this.closable() && !this.busy()) this.closed.emit();
  }

  /** Not at the end of selecting text, which can start inside and leave the dialog. */
  protected clicked(event: Event): void {
    const outside = event.target === event.currentTarget && !this.pressedInside;
    this.pressedInside = false;
    if (outside && !this.edited) this.close();
  }
}
