import { Component, DOCUMENT, inject, input, output } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { CopyField } from '@jagveerllc/platform/ui';

/**
 * What the report dialog shows a visitor: signing in, and a copyright notice, which needs no account. The notice goes
 * to the instance's `support` link: by email when that is an address, otherwise on the page it opens.
 */
@Component({
  selector: 'app-report-signed-out',
  imports: [CopyField],
  template: `
    <div class="dialog-body space-y-5">
      <div>
        <p class="text-sm text-fg-2" i18n>Your report goes to the moderators.</p>
        <button type="button" class="btn btn-primary mt-3" autofocus (click)="auth.login()" i18n>
          Sign in to report
        </button>
      </div>
      @if (address) {
        <section class="border-t border-line pt-5" aria-labelledby="report-notice">
          <h3 id="report-notice" class="section-title text-sm" i18n>Is it a copy of your work?</h3>
          <p class="mt-2 text-sm text-fg-2" i18n>
            You can send a copyright notice without an account. Say what the original work is, that
            you may act for it, and how to reach you. The email has the address of this page and a
            line for each.
          </p>
          <a class="btn btn-secondary my-3" [href]="notice()" i18n>Write the email</a>
          <app-copy-field [label]="label" [text]="address" testId="report-address" />
        </section>
      } @else if (support) {
        <section class="border-t border-line pt-5" aria-labelledby="report-notice">
          <h3 id="report-notice" class="section-title text-sm" i18n>Is it a copy of your work?</h3>
          <p class="mt-2 text-sm text-fg-2" i18n>
            You can send a copyright notice on the support page. Say what the original work is, that
            you may act for it, and how to reach you, and add the address of this page.
          </p>
          <a
            class="btn btn-secondary mt-3"
            [href]="support.url"
            [attr.target]="support.url.startsWith('https:') ? '_blank' : null"
            rel="noopener noreferrer"
            i18n
            >Open the support page</a
          >
        </section>
      }
    </div>
    <div class="dialog-footer">
      <button type="button" class="btn btn-ghost" (click)="closed.emit()" i18n>Cancel</button>
    </div>
  `,
})
export class ReportSignedOut {
  readonly kind = input.required<string>();
  readonly itemId = input.required<string>();
  readonly closed = output<void>();

  protected readonly auth = inject(AuthService);
  protected readonly label = $localize`Email address`;
  protected readonly support = inject(PLATFORM_CONFIG).customization.links.find(
    (link) => link.key === 'support'
  );
  /** The server only takes a `mailto:` that is one address and nothing else. */
  protected readonly address = this.support?.url.startsWith('mailto:')
    ? this.support.url.slice(7)
    : null;
  private readonly location = inject(DOCUMENT).location;

  /** The points are those that the terms ask for. The page's query stays out: it can hold somebody's link. */
  protected notice(): string {
    const page = this.location.origin + this.location.pathname;
    const lines = [
      $localize`Where the copy is: ${page}:page: (${this.kind()}:kind: ${this.itemId()}:id:)`,
      $localize`What was copied:`,
      $localize`The original work:`,
      $localize`Why you may act for it (it is yours, or you act for its owner):`,
      $localize`Your name and how to reach you:`,
    ];
    const subject = encodeURIComponent($localize`Copyright notice`);
    return `mailto:${this.address}?subject=${subject}&body=${encodeURIComponent(lines.join('\r\n\r\n'))}`;
  }
}
