import { Component, Injectable, inject, signal } from '@angular/core';
import { ConfirmDialogComponent } from './confirm-dialog';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** A red confirm button (the default) or the primary one. */
  destructive?: boolean;
}

export type ConfirmAnswer = 'confirm' | 'alternative' | 'cancel';

type Question = ConfirmOptions & {
  alternativeLabel?: string;
  resolve: (answer: ConfirmAnswer) => void;
};

/**
 * Asks a question in the app's own dialog from code that can't render one, such as a route guard. Never use
 * `window.confirm()`. The app renders `<app-confirm-outlet />` once, next to its router outlet.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private readonly question = signal<Question | null>(null);
  readonly pending = this.question.asReadonly();

  /** Resolves to whether the person confirmed. */
  async ask(options: ConfirmOptions): Promise<boolean> {
    return (await this.open(options)) === 'confirm';
  }

  /** Like {@link ask}, with a second way to go on. */
  choose(options: ConfirmOptions & { alternativeLabel: string }): Promise<ConfirmAnswer> {
    return this.open(options);
  }

  answer(answer: ConfirmAnswer): void {
    const question = this.question();
    this.question.set(null);
    question?.resolve(answer);
  }

  private open(options: ConfirmOptions & { alternativeLabel?: string }): Promise<ConfirmAnswer> {
    // A new question answers one that is still open with "cancel".
    this.question()?.resolve('cancel');
    return new Promise((resolve) => this.question.set({ ...options, resolve }));
  }
}

@Component({
  selector: 'app-confirm-outlet',
  imports: [ConfirmDialogComponent],
  template: `
    @if (confirm.pending(); as question) {
      <app-confirm-dialog
        [title]="question.title"
        [message]="question.message"
        [confirmLabel]="question.confirmLabel ?? words.confirm"
        [cancelLabel]="question.cancelLabel ?? words.cancel"
        [alternativeLabel]="question.alternativeLabel ?? null"
        [destructive]="question.destructive ?? true"
        (confirmed)="confirm.answer('confirm')"
        (alternative)="confirm.answer('alternative')"
        (cancelled)="confirm.answer('cancel')"
      />
    }
  `,
})
export class ConfirmOutletComponent {
  protected readonly confirm = inject(ConfirmService);
  protected readonly words = { confirm: $localize`Confirm`, cancel: $localize`Cancel` };
}
