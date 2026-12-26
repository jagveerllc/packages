import { Component, input, signal } from '@angular/core';
import { ReportDialogComponent } from './report-dialog.component';

/**
 * Reports something that other people published, to a visitor too: the dialog lets them sign in, or send a copyright
 * notice by email.
 *
 * `<app-report-button heading="Report this game" kind="title" [itemId]="game.id" />`
 */
@Component({
  selector: 'app-report-button',
  imports: [ReportDialogComponent],
  host: { class: 'contents' },
  template: `
    <button
      type="button"
      [class]="buttonClass()"
      (click)="reporting.set(true)"
      data-testid="report"
    >
      {{ label() ?? heading() }}
    </button>
    @if (reporting()) {
      <app-report-dialog
        [heading]="heading()"
        [kind]="kind()"
        [itemId]="itemId()"
        (closed)="reporting.set(false)"
      />
    }
  `,
})
export class ReportButton {
  /** What is reported, such as "Report this game". */
  readonly heading = input.required<string>();
  /** The button's own words, where the heading is too long for it. */
  readonly label = input<string>();
  /** The app's word for it and its ID, as the server's `IReportableContent` knows them. */
  readonly kind = input.required<string>();
  readonly itemId = input.required<string>();
  readonly buttonClass = input('btn btn-ghost btn-sm');
  protected readonly reporting = signal(false);
}
