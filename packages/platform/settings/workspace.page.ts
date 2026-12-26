import { Component, computed, inject } from '@angular/core';
import { Workspaces, roleName } from '@jagveerllc/platform/shell';

/** `/w/:slug/settings`: what Accounts knows about the workspace, and where to change it. */
@Component({
  selector: 'app-workspace-settings',
  template: `
    @if (workspaces.current(); as workspace) {
      <div class="page-header">
        <div>
          <h1 class="page-title" i18n>Workspace</h1>
          <p class="page-subtitle" i18n>The same in every app that {{ workspace.name }} uses.</p>
        </div>
        @if (href(); as url) {
          <div class="page-actions">
            <a
              class="btn btn-secondary"
              rel="noreferrer"
              [href]="url"
              data-testid="manage-workspace"
              i18n
              >Manage the workspace</a
            >
          </div>
        }
      </div>
      <dl class="card" data-testid="workspace-details">
        <div class="setting setting-inline">
          <dt class="text-sm font-medium text-fg" i18n>Name</dt>
          <dd class="min-w-0 text-sm break-words text-fg-2">{{ workspace.name }}</dd>
        </div>
        <div class="setting setting-inline">
          <dt class="text-sm font-medium text-fg" i18n>Address</dt>
          <dd class="min-w-0 text-sm break-all text-fg-2">{{ '/w/' + workspace.slug }}</dd>
        </div>
        <div class="setting setting-inline">
          <dt class="text-sm font-medium text-fg" i18n>Kind</dt>
          <dd class="text-sm text-fg-2">
            @if (workspace.kind === 'Team') {
              <ng-container i18n>Team</ng-container>
            } @else {
              <ng-container i18n>Personal workspace</ng-container>
            }
          </dd>
        </div>
        <div class="setting setting-inline">
          <dt class="text-sm font-medium text-fg" i18n>Your role</dt>
          <dd class="text-sm text-fg-2">{{ roleName(workspace.role) }}</dd>
        </div>
      </dl>
    }
  `,
})
export class WorkspaceSettings {
  protected readonly workspaces = inject(Workspaces);
  protected readonly roleName = roleName;
  protected readonly href = computed(() =>
    this.workspaces.canManage() ? this.workspaces.accountUrl('manageWorkspace') : null
  );
}
