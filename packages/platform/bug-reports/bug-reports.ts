import { DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { browserLog, reportPath } from './browser-log';
import { takeScreenshot } from './screenshot';

/** What was on the screen and in the console when the person began a bug report. */
export interface BugReportPage {
  /** Without its query, which can hold somebody's link. */
  path: string;
  log: string;
  /** The `data:` address of a JPEG, or null when the page can't be drawn. */
  screenshot: Promise<string | null>;
}

/**
 * "Report a bug" in the person's menu. The app's server hands the report to Accounts, which emails it to the address that
 * the installation has for all its apps. `<app-root>` shows the dialog.
 */
@Injectable({ providedIn: 'root' })
export class BugReports {
  private readonly document = inject(DOCUMENT);
  private readonly config = inject(PLATFORM_CONFIG);
  private readonly auth = inject(AuthService);
  private readonly open = signal<BugReportPage | null>(null);

  readonly possible = computed(() => this.config.bugReports && this.auth.isAuthenticated());
  /** What `<app-bug-report>` is about, while it is open. */
  readonly page = this.open.asReadonly();

  start(): void {
    if (this.config.textOnlyBugReports) {
      this.open.set({ path: '/', log: '', screenshot: Promise.resolve(null) });
      return;
    }
    this.open.set({
      path: reportPath(this.document.location.pathname),
      // Before the picture, which can bring messages of its own.
      log: browserLog(),
      screenshot: takeScreenshot(this.document, 'app-bug-report'),
    });
  }

  close(): void {
    this.open.set(null);
  }
}
