import { Component, ElementRef, afterRenderEffect, inject, input, output } from '@angular/core';
import { NEXT_DIALOG_ID } from './dialog';
import { DialogFocusDirective } from './dialog-focus.directive';

/**
 * A confirmation dialog. Emits `confirmed` or `cancelled`; the confirm button is red unless `destructive` is false.
 * Escape and a click outside cancel. While `busy`, it can't be confirmed again or closed. `alternativeLabel` adds a
 * second way to go on, for example "Save and leave".
 *
 * When the confirmed action fails, keep the dialog open and pass `error`: a message on the page behind it is out of
 * reach. Clear it when the action starts again.
 */
@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  imports: [DialogFocusDirective],
  template: `
    <div class="dialog-backdrop" (click)="cancel()">
      <div
        appDialogFocus
        (escaped)="cancel()"
        class="dialog max-w-md"
        role="alertdialog"
        aria-modal="true"
        [attr.aria-labelledby]="titleId"
        [attr.aria-describedby]="messageId"
        (click)="$event.stopPropagation()"
      >
        <div class="dialog-body">
          <h2 [id]="titleId" class="dialog-title">{{ title() }}</h2>
          <p [id]="messageId" class="mt-2 text-sm text-fg-2">{{ message() }}</p>
          @if (error(); as text) {
            <p class="notice notice-danger mt-4 break-words" role="alert">{{ text }}</p>
          }
        </div>
        <div class="dialog-footer">
          <!-- An alertdialog focuses its least destructive action (appDialogFocus picks [autofocus]). -->
          <button
            type="button"
            class="btn btn-ghost"
            (click)="cancel()"
            [disabled]="busy()"
            autofocus
          >
            {{ cancelLabel() }}
          </button>
          @if (alternativeLabel(); as label) {
            <button
              type="button"
              class="btn btn-secondary"
              [disabled]="busy()"
              (click)="!busy() && alternative.emit()"
              data-testid="alternative"
            >
              {{ label }}
            </button>
          }
          <button
            type="button"
            class="btn"
            [class]="destructive() ? 'btn-danger' : 'btn-primary'"
            [disabled]="busy()"
            (click)="!busy() && confirmed.emit()"
            data-testid="confirm"
          >
            @if (busy()) {
              <span class="spinner spinner-sm"></span>
            }
            {{ confirmLabel() }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class ConfirmDialogComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly id = inject(NEXT_DIALOG_ID)();
  readonly titleId = `confirm-title-${this.id}`;
  readonly messageId = `confirm-message-${this.id}`;
  readonly title = input.required<string>();
  readonly message = input.required<string>();
  readonly confirmLabel = input<string>($localize`Confirm`);
  readonly cancelLabel = input<string>($localize`Cancel`);
  readonly alternativeLabel = input<string | null>(null);
  readonly destructive = input(true);
  /** While the confirmed action runs: the confirm button shows a spinner and is disabled. */
  readonly busy = input(false);
  /** Why the confirmed action failed. */
  readonly error = input<string | null>(null);

  readonly confirmed = output<void>();
  readonly alternative = output<void>();
  readonly cancelled = output<void>();

  constructor() {
    // The buttons are disabled while busy, which drops the focus out of the dialog.
    let ran = false;
    afterRenderEffect(() => {
      if (this.busy()) {
        ran = true;
        return;
      }
      if (!ran) return;
      ran = false;
      const host = this.host.nativeElement;
      const active = host.ownerDocument.activeElement;
      if (!active || active === host.ownerDocument.body)
        host.querySelector<HTMLElement>('[data-testid="confirm"]')?.focus();
    });
  }

  /** Escape, the backdrop and Cancel: ignored while the confirmed action runs. */
  cancel(): void {
    if (!this.busy() && !this.host.nativeElement.closest('[inert]')) {
      this.cancelled.emit();
    }
  }
}
