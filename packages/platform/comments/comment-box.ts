import { Component, ElementRef, inject, input, model, output, viewChild } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { RegionNumberPipe } from '@jagveerllc/platform/i18n';

let boxes = 0;

/**
 * Where a person writes a comment, or signs in to write one. The app sends it, and empties `text` when it arrived. Until
 * then, and when it fails, the box keeps what the person wrote.
 *
 * ```html
 * <app-comment-box
 *   [(text)]="draft"
 *   audience="The workspace sees it, and whoever has a secret link."
 *   [busy]="sending()"
 *   [error]="problem()"
 *   (send)="post($event)"
 * >
 *   <label>…a choice about the comment, next to the button…</label>
 *   <p commentAbove>Replying to &#64;ada</p>
 * </app-comment-box>
 * ```
 */
@Component({
  selector: 'app-comment-box',
  imports: [RegionNumberPipe],
  host: { class: 'block' },
  template: `
    @if (auth.isAuthenticated()) {
      <form (submit)="$event.preventDefault(); submit()">
        <ng-content select="[commentAbove]" />
        <label class="sr-only" [for]="id">{{ label() ?? words.label }}</label>
        <textarea
          #box
          class="textarea min-h-20 max-sm:text-base"
          rows="2"
          [id]="id"
          [attr.maxlength]="maxLength()"
          [attr.aria-describedby]="audience() ? id + '-audience' : null"
          [placeholder]="placeholder() ?? words.placeholder"
          [readOnly]="busy()"
          [value]="text()"
          (input)="text.set(box.value)"
          (keydown.control.enter)="$event.preventDefault(); submit()"
          (keydown.meta.enter)="$event.preventDefault(); submit()"
        ></textarea>
        @if (audience(); as who) {
          <p class="hint" [id]="id + '-audience'">{{ who }}</p>
        }
        @if (error(); as problem) {
          <p class="field-error" role="alert">{{ problem }}</p>
        }
        <div class="mt-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
          <div class="mr-auto min-w-0"><ng-content /></div>
          <span class="text-xs text-fg-3 tabular-nums"
            >{{ text().length | regionNumber }} / {{ maxLength() | regionNumber }}</span
          >
          <!-- Not disabled when there is nothing to send: that would drop the focus after each comment. -->
          <button
            type="submit"
            class="btn btn-primary"
            [disabled]="disabled()"
            [attr.aria-disabled]="busy() || !text().trim() || null"
          >
            @if (busy()) {
              <span class="spinner spinner-sm" aria-hidden="true"></span>
            }
            {{ button() ?? words.button }}
          </button>
        </div>
      </form>
    } @else {
      <button type="button" class="btn btn-secondary" (click)="auth.login()" i18n>
        Sign in to comment
      </button>
    }
  `,
})
export class CommentBox {
  /** What the person has written so far. */
  readonly text = model('');
  /** Who will see the comment, in a sentence. */
  readonly audience = input('');
  /** For screen readers. "Comment", unless it is something else, such as a reply. */
  readonly label = input<string>();
  readonly placeholder = input<string>();
  /** The button's words. "Post comment", unless it does something else. */
  readonly button = input<string>();
  readonly maxLength = input(1000);
  /** It is being sent. */
  readonly busy = input(false);
  /** Why it couldn't be sent. */
  readonly error = input('');
  /** Nothing can be posted right now, such as a reply to a comment that is gone. */
  readonly disabled = input(false);
  /** The comment, without the spaces around it. */
  readonly send = output<string>();

  protected readonly auth = inject(AuthService);
  protected readonly id = `comment-${++boxes}`;
  protected readonly words = {
    label: $localize`Comment`,
    placeholder: $localize`Share a thought or ask a question…`,
    button: $localize`Post comment`,
  };
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  /** Puts the cursor in the box, for example to write a reply. */
  focus(): void {
    this.box()?.nativeElement.focus();
  }

  protected submit(): void {
    if (this.busy() || this.disabled()) return;
    const text = this.text().trim();
    if (text) this.send.emit(text);
    else this.focus();
  }
}
