import { HttpClient } from '@angular/common/http';
import {
  Component,
  DOCUMENT,
  DestroyRef,
  type OnInit,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { finalize } from 'rxjs';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { Dialog, ToastService } from '@jagveerllc/platform/ui';
import type { BugReportPage } from './bug-reports';

/**
 * Says what is wrong with the app, with a picture of the page and the browser's log unless the person leaves them out. It
 * shows both before anything is sent. When the report can't be sent, the dialog stays open with what the person wrote.
 */
@Component({
  selector: 'app-bug-report',
  imports: [Dialog],
  host: { class: 'contents' },
  template: `
    <app-dialog
      [heading]="words.heading"
      [detail]="words.detail"
      [busy]="busy()"
      testId="bug-report"
      (closed)="closed.emit()"
    >
      <form class="contents" (submit)="$event.preventDefault(); send()">
        <div class="dialog-body space-y-5">
          @if (!textOnly) {
            <p class="break-all text-sm text-fg-2" dir="ltr">{{ page().path }}</p>
          }
          <div>
            <label class="label" for="bug-report-text" i18n>What went wrong?</label>
            <textarea
              id="bug-report-text"
              class="textarea max-sm:text-base"
              rows="4"
              maxlength="4000"
              required
              aria-describedby="bug-report-hint"
              [value]="text()"
              (input)="text.set($any($event.target).value)"
            ></textarea>
            <p id="bug-report-hint" class="hint" i18n>What did you do, and what happened then?</p>
          </div>
          @if (!textOnly) {
            <div class="space-y-2">
              <label class="flex w-fit cursor-pointer items-center gap-3 text-sm">
                <input
                  class="checkbox"
                  type="checkbox"
                  [checked]="withScreenshot()"
                  (change)="withScreenshot.set($any($event.target).checked)"
                  data-testid="bug-report-screenshot"
                />
                <ng-container i18n>Include a screenshot</ng-container>
              </label>
              @if (withScreenshot()) {
                @if (screenshot(); as picture) {
                  <img
                    [src]="picture"
                    alt="The page as it is sent"
                    i18n-alt
                    class="max-h-48 w-full rounded-lg border border-line bg-surface-2 object-contain"
                  />
                } @else {
                  <p class="flex items-center gap-2 text-sm text-fg-2" role="status">
                    @if (screenshot() === null) {
                      <ng-container i18n
                        >There is no picture of this page. The rest is sent.</ng-container
                      >
                    } @else {
                      <span class="spinner spinner-sm" aria-hidden="true"></span>
                      <ng-container i18n>Taking the screenshot…</ng-container>
                    }
                  </p>
                }
              }
            </div>
            <div class="space-y-2">
              <label class="flex w-fit cursor-pointer items-center gap-3 text-sm">
                <input
                  class="checkbox"
                  type="checkbox"
                  [checked]="withLog()"
                  (change)="withLog.set($any($event.target).checked)"
                  data-testid="bug-report-log"
                />
                <ng-container i18n>Include browser logs</ng-container>
              </label>
              @if (withLog()) {
                <details class="text-sm text-fg-2">
                  <summary class="w-fit cursor-pointer" i18n>Show the logs</summary>
                  <pre
                    class="mt-2 max-h-48 overflow-auto rounded-lg border border-line bg-surface-2 p-3 text-xs"
                    tabindex="0"
                    role="region"
                    aria-label="Browser logs"
                    i18n-aria-label
                    >{{ page().log || words.noLog }}</pre>
                </details>
              }
            </div>
          }
        </div>
        @if (error(); as text) {
          <p class="notice notice-danger mx-5 mt-2 mb-4 break-words" role="alert">{{ text }}</p>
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
    </app-dialog>
  `,
})
export class BugReportDialog implements OnInit {
  readonly page = input.required<BugReportPage>();
  /** The report was sent, or the person gave up. */
  readonly closed = output<void>();

  protected readonly textOnly = inject(PLATFORM_CONFIG).textOnlyBugReports === true;
  protected readonly words = {
    heading: bugReportLabel(),
    detail: this.textOnly
      ? $localize`Support receives your description, account ID and app version. Leave out passwords and private information.`
      : inject(PLATFORM_CONFIG).supportAnswersBugReports
        ? $localize`It goes to the people who run ${inject(PLATFORM_CONFIG).app.name}:app:, with your account ID. They answer in Support.`
        : $localize`It goes to the people who run ${inject(PLATFORM_CONFIG).app.name}:app:, with your email address so that they can answer.`,
    noLog: $localize`Nothing yet`,
  };
  protected readonly text = signal('');
  protected readonly withScreenshot = signal(true);
  protected readonly withLog = signal(true);
  /** Null when there is none, undefined until it is known. */
  protected readonly screenshot = signal<string | null | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private readonly window = inject(DOCUMENT).defaultView!;
  private last = '';
  private requestId?: string;
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    void this.page().screenshot.then((picture) => this.screenshot.set(picture));
  }

  protected async send(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const { path, log, screenshot } = this.page();
    const { innerWidth, innerHeight, devicePixelRatio, navigator } = this.window;
    const picture = !this.textOnly && this.withScreenshot() ? await screenshot : null;
    const report = this.textOnly
      ? { text: this.text().trim(), path: '/' }
      : {
          text: this.text().trim(),
          path,
          window: `${innerWidth} × ${innerHeight}, ${Number(devicePixelRatio.toFixed(2))}x`,
          language: navigator.language,
          // In base64, without what makes it an address.
          screenshot: picture?.slice(picture.indexOf(',') + 1) ?? null,
          log: this.withLog() ? log : null,
        };
    const payload = report.text;
    if (!this.requestId || this.last !== payload) {
      this.last = payload;
      this.requestId = globalThis.crypto?.randomUUID?.();
    }
    this.http
      .post('/api/bug-reports', report, {
        ...inlineErrors(),
        ...(this.requestId && { headers: { 'Idempotency-Key': this.requestId } }),
      })
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: () => {
          this.toast.success($localize`Thanks. Your report was sent.`);
          if (!this.destroyRef.destroyed) this.closed.emit();
        },
        error: (error: unknown) => this.error.set(errorMessage(error)),
      });
  }
}

/** What it is called in the menu and in its dialog. Read when a component is created, once the language is known. */
export const bugReportLabel = () => $localize`Report a bug`;
