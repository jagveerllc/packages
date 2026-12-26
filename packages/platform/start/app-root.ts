import { Component, DOCUMENT, Injector, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, ResolveEnd, Router, RouterOutlet } from '@angular/router';
import { BugReportDialog, BugReports } from '@jagveerllc/platform/bug-reports';
import { HomeScreenSteps, PageTitle } from '@jagveerllc/platform/shell';
import {
  Announcer,
  ConfirmOutletComponent,
  ToastContainerComponent,
} from '@jagveerllc/platform/ui';

/** The root of every app: the page, and what lies over it. */
@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    ToastContainerComponent,
    ConfirmOutletComponent,
    HomeScreenSteps,
    BugReportDialog,
  ],
  template: `
    <router-outlet />
    <app-confirm-outlet />
    <app-home-screen-steps />
    @if (bugReports.page(); as page) {
      <app-bug-report [page]="page" (closed)="bugReports.close()" />
    }
    <app-toast-container />
    <div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="announcer">
      {{ announcer.message() }}
    </div>
  `,
})
export class AppRoot {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  protected readonly announcer = inject(Announcer);
  protected readonly bugReports = inject(BugReports);

  constructor() {
    const title = inject(PageTitle);
    let shown: string | null = null;
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        // The router would name the page after building it, over the name the page has given itself.
        if (event instanceof ResolveEnd) title.updateTitle(event.state);
        if (!(event instanceof NavigationEnd)) return;
        const path = event.urlAfterRedirects.split(/[?#]/, 1)[0];
        // The first page, a filter and an anchor leave the focus where it is.
        if (shown !== null && shown !== path) {
          afterNextRender(() => this.focusPage(), { injector: this.injector });
        }
        shown = path;
      });
  }

  /** The next Tab starts at the new page, unless the page has already put the focus somewhere. */
  private focusPage(): void {
    const main = this.document.getElementById('main-content');
    const active = this.document.activeElement;
    if (main?.contains(active) || active?.closest('[role="dialog"]')) return;
    main?.focus({ preventScroll: true });
  }
}
