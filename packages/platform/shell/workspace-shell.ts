import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { Workspaces } from './workspaces';

/** The component of the `/w/:slug` route. It says so when the workspace's plan doesn't include this app. */
@Component({
  selector: 'app-workspace-shell',
  imports: [RouterOutlet],
  // A flex column, so that a page can fill the height below the app bar.
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @if (workspaces.included()) {
      <router-outlet />
    } @else {
      <div class="page">
        <div
          class="mx-auto flex max-w-md flex-col items-center py-16 text-center"
          data-testid="not-included"
        >
          <h1 class="page-title" i18n>This workspace doesn't include {{ app }}</h1>
          <p class="page-subtitle" i18n>
            The plan of {{ workspaces.current()?.name }} doesn't have {{ app }}. Switch to another
            workspace, or add {{ app }} to this one's plan.
          </p>
          @if (workspaces.accountUrl('upgrade'); as href) {
            <a rel="noreferrer" [href]="href" class="btn btn-primary mt-8" i18n>Add {{ app }}</a>
          }
        </div>
      </div>
    }
  `,
})
export class WorkspaceShell {
  protected readonly workspaces = inject(Workspaces);
  protected readonly app = inject(PLATFORM_CONFIG).app.name;
}
