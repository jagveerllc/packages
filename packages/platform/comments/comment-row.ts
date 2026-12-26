import { Component, inject, input, output } from '@angular/core';
import { HiddenNotice, ReportButton } from '@jagveerllc/platform/accounts';
import { RegionDatePipe, RelativeTimePipe } from '@jagveerllc/platform/i18n';
import { ProfileName, type ProfileSummary } from '@jagveerllc/platform/profiles';
import { ConfirmService } from '@jagveerllc/platform/ui';

/** A comment, as the app's server writes it. */
export interface CommentView {
  id: string;
  /** Null: nobody whom the viewer can see. */
  author: ProfileSummary | null;
  /** Plain text. Null: not shown now, such as a spoiler. */
  text: string | null;
  createdAt: string;
  /** The viewer wrote it. */
  mine: boolean;
  canDelete: boolean;
  /** A moderator hid it. Only its author still sees it. */
  hidden: boolean;
}

/**
 * One comment: who wrote it and when, what it says, and the buttons to report or delete it. It asks before it says
 * `remove`, and the app deletes it. The app's own buttons go inside, and `commentLead` stands before the text:
 *
 * ```html
 * <app-comment-row [comment]="comment" (remove)="delete(comment)">
 *   <span commentLead>&#64;ada</span>
 *   <button type="button" class="btn btn-ghost btn-sm">Reply</button>
 * </app-comment-row>
 * ```
 */
@Component({
  selector: 'app-comment-row',
  imports: [HiddenNotice, ProfileName, RegionDatePipe, RelativeTimePipe, ReportButton],
  host: { class: 'block' },
  template: `
    @let c = comment();
    <article class="wrap-anywhere" [attr.data-comment-id]="c.id">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        @if (c.author; as author) {
          <app-profile-name [profile]="author" />
        }
        @if (c.mine) {
          <span class="badge" i18n>You</span>
        }
        <time
          class="text-xs text-fg-3"
          [attr.datetime]="c.createdAt"
          [title]="c.createdAt | regionDate: 'dateTime'"
          >{{ c.createdAt | relativeTime }}</time
        >
      </div>
      @if (c.text !== null) {
        <!-- One line: the text keeps its own spaces and lines. -->
        <!-- prettier-ignore -->
        <p class="mt-1.5 text-sm whitespace-pre-wrap text-fg-2" dir="auto"><ng-content select="[commentLead]" />{{ c.text }}</p>
      }
      @if (c.hidden) {
        <app-hidden-notice class="mt-2" i18n>Nobody else sees this comment.</app-hidden-notice>
      }
      <div class="mt-1 -ml-3 flex flex-wrap items-center">
        <ng-content />
        @if (!c.mine) {
          <app-report-button
            heading="Report this comment"
            i18n-heading
            label="Report"
            i18n-label
            [kind]="'comment'"
            [itemId]="c.id"
          />
        }
        @if (c.canDelete) {
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            [attr.aria-disabled]="busy() || null"
            (click)="ask()"
            i18n
          >
            Delete
          </button>
        }
      </div>
    </article>
  `,
})
export class CommentRow {
  readonly comment = input.required<CommentView>();
  /** It is being deleted. */
  readonly busy = input(false);
  /** The person confirmed that it should go. */
  readonly remove = output<void>();

  private readonly confirm = inject(ConfirmService);

  protected async ask(): Promise<void> {
    if (this.busy()) return;
    const sure = await this.confirm.ask({
      title: $localize`Delete this comment?`,
      message: $localize`It is gone for everyone, for good.`,
      confirmLabel: $localize`Delete`,
    });
    if (sure) this.remove.emit();
  }
}
