import { Component, inject } from '@angular/core';
import { Workspaces } from '@jagveerllc/platform/shell';

/**
 * Tells someone that a moderator hid what they made, what that means, and where to read why and to appeal.
 *
 * `<app-hidden-notice>Nobody else sees this comment.</app-hidden-notice>`
 */
@Component({
  selector: 'app-hidden-notice',
  host: { class: 'block' },
  template: `
    <div class="notice notice-warning flex-wrap" data-testid="hidden-notice">
      <p><strong i18n>Hidden by a moderator.</strong>&ngsp;<ng-content /></p>
      @if (workspaces.accountUrl('decisions'); as url) {
        <a class="link" rel="noreferrer" [href]="url" i18n>See the decision or appeal</a>
      }
    </div>
  `,
})
export class HiddenNotice {
  protected readonly workspaces = inject(Workspaces);
}
