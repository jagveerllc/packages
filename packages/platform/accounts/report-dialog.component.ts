import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { AuthService } from '@jagveerllc/platform/auth';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { Dialog, ToastService } from '@jagveerllc/platform/ui';
import { ReportSignedOut } from './report-signed-out';

/** The categories of Accounts, which has the one list for every app. */
const categories = (): readonly (readonly [value: string, label: string])[] => [
  ['spam', $localize`Spam or a scam`],
  ['harassment', $localize`Harassment or hate`],
  ['unsafe', $localize`Violence, self-harm or sexual content`],
  ['illegal', $localize`Something illegal`],
  ['copyright', $localize`It copies someone’s work`],
  ['impersonation', $localize`It pretends to be someone else`],
  ['malware', $localize`Malware or a harmful link`],
  ['other', $localize`Something else`],
];

/**
 * Reports something to the moderators, through the app's own `POST /api/reports` (`MapReports()` on the server). The
 * page shows it, also to a visitor, and removes it on `closed`. A visitor can sign in, or send a copyright notice by
 * email. When the report can't be sent, the dialog stays open with what the person wrote.
 *
 * `<app-report-dialog heading="Report this post" kind="post" [itemId]="post.id" (closed)="reporting.set(false)" />`
 */
@Component({
  selector: 'app-report-dialog',
  imports: [Dialog, ReportSignedOut],
  template: `
    <app-dialog
      [heading]="heading()"
      panelClass="max-w-md"
      [busy]="busy()"
      (closed)="closed.emit()"
    >
      @if (auth.isAuthenticated()) {
        <form class="contents" (submit)="$event.preventDefault(); send()">
          <div class="dialog-body space-y-5">
            <fieldset>
              <legend class="label" i18n>What is wrong with it?</legend>
              <div class="divide-y divide-line rounded-xl border border-line bg-surface-2">
                @for (option of categories; track option[0]) {
                  <label class="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm">
                    <input
                      class="checkbox"
                      type="radio"
                      name="report-category"
                      required
                      [value]="option[0]"
                      (change)="category.set(option[0])"
                    />
                    {{ option[1] }}
                  </label>
                }
              </div>
            </fieldset>
            <div>
              <label class="label" for="report-reason">
                @if (category() === 'other') {
                  <ng-container i18n>Say what is wrong with it</ng-container>
                } @else {
                  <ng-container i18n>Anything to add? (optional)</ng-container>
                }
              </label>
              <textarea
                id="report-reason"
                class="textarea max-sm:text-base"
                rows="3"
                maxlength="1000"
                aria-describedby="report-hint"
                [required]="category() === 'other'"
                [value]="reason()"
                (input)="reason.set($any($event.target).value)"
              ></textarea>
              <p id="report-hint" class="hint" i18n>The author isn’t told who reported it.</p>
            </div>
          </div>
          @if (error(); as text) {
            <p class="notice notice-danger mx-5 mt-2 mb-4 break-words" role="alert">
              {{ text }}
            </p>
          }
          <div class="dialog-footer">
            <button
              type="button"
              class="btn btn-ghost"
              [disabled]="busy()"
              (click)="closed.emit()"
              i18n
            >
              Cancel
            </button>
            <!-- Not disabled while it sends: that would drop the focus out of the dialog. -->
            <button type="submit" class="btn btn-primary" [attr.aria-disabled]="busy() || null">
              @if (busy()) {
                <span class="spinner spinner-sm" aria-hidden="true"></span>
              }
              <ng-container i18n>Send report</ng-container>
            </button>
          </div>
        </form>
      } @else {
        <app-report-signed-out
          class="contents"
          [kind]="kind()"
          [itemId]="itemId()"
          (closed)="closed.emit()"
        />
      }
    </app-dialog>
  `,
})
export class ReportDialogComponent {
  /** What is reported, such as "Report this post". */
  readonly heading = input.required<string>();
  /** The app's word for it and its ID, as the server's `IReportableContent` knows them. */
  readonly kind = input.required<string>();
  readonly itemId = input.required<string>();
  /** The report was sent, or the person gave up. */
  readonly closed = output<void>();

  protected readonly auth = inject(AuthService);
  protected readonly categories = categories();
  protected readonly category = signal('');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private last = '';
  private requestId?: string;
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected send(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const report = {
      kind: this.kind(),
      id: this.itemId(),
      category: this.category(),
      reason: this.reason().trim() || null,
    };
    const payload = JSON.stringify(report);
    if (!this.requestId || this.last !== payload) {
      this.last = payload;
      this.requestId = globalThis.crypto?.randomUUID?.();
    }
    this.http
      .post('/api/reports', report, {
        ...inlineErrors(),
        ...(this.requestId && { headers: { 'Idempotency-Key': this.requestId } }),
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          this.toast.success($localize`Thanks. A moderator will look at it.`);
          // Someone who left the page meanwhile has still sent it.
          if (!this.destroyRef.destroyed) this.closed.emit();
        },
        error: (error: unknown) => this.error.set(errorMessage(error)),
      });
  }
}
