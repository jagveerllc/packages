import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { inlineErrors } from '@jagveerllc/platform/http';
import { type Workspace, Workspaces } from '@jagveerllc/platform/shell';
import { LoadErrorComponent } from '@jagveerllc/platform/ui';
import { firstValueFrom } from 'rxjs';
import {
  type ApiKey,
  type ApiKeyPermission,
  type ApiKeySource,
  ApiKeysComponent,
} from './api-keys.component';

/**
 * The page `/settings/api-keys` of every app: the person's keys in one workspace, and everyone's for its Owners and
 * Admins. The server's side is `AddApiKeys` and `MapApiKeys`. The app says what a key can do here:
 *
 * `<app-api-keys-page [permissions]="permissions()" example="/api/workspaces/{slug}/products" feature="agents" />`
 *
 * What is inside the element stands above the list.
 */
@Component({
  selector: 'app-api-keys-page',
  imports: [ApiKeysComponent, LoadErrorComponent, RouterLink],
  host: { class: 'block' },
  template: `
    @if (source(); as source) {
      <app-api-keys
        [source]="source"
        [holder]="label(workspaces.current()!)"
        [permissions]="permissions()"
        [description]="description()"
        [disabledReason]="disabledReason()"
        [example]="disabledReason() ? '' : example().replace('{slug}', slug()!)"
      >
        <div keyContext class="mb-4 space-y-2 text-sm text-fg-2">
          @if (workspaces.workspaces().length > 1) {
            <label class="label" for="api-key-workspace" i18n>Workspace</label>
            <select
              #picker
              id="api-key-workspace"
              class="select max-w-sm"
              (change)="workspaces.select(picker.value)"
              data-testid="api-key-workspace"
            >
              @for (workspace of workspaces.workspaces(); track workspace.id) {
                <option [value]="workspace.slug" [selected]="workspace.slug === slug()">
                  {{ label(workspace) }}
                </option>
              }
            </select>
          }
          @if (disabledReason() && workspaces.canManage()) {
            @if (workspaces.accountUrl('upgrade'); as href) {
              <p>
                <a class="link" rel="noreferrer" [href]="href" i18n>Upgrade</a>
              </p>
            }
          } @else if (workspaces.canManage() && workspaces.current()?.kind === 'Team') {
            <p i18n>You also see the keys of the other members, and can revoke them.</p>
          }
          <ng-content />
        </div>
        @if (connect) {
          <p keyHelp class="mt-4 text-sm">
            <a class="link" routerLink="/connect" i18n
              >Connect an assistant with your account instead</a
            >
          </p>
        }
      </app-api-keys>
    } @else {
      <div class="page page-narrow">
        <h1 class="page-title" i18n>API keys</h1>
        @if (workspaces.status() === 'error') {
          <app-load-error
            class="mt-4"
            compact
            message="Could not load your workspaces."
            i18n-message
            (retry)="workspaces.reload()"
          />
        } @else if (workspaces.status() === 'idle' || workspaces.status() === 'loading') {
          <p class="mt-4 text-sm text-fg-2" role="status" i18n>Loading your workspaces…</p>
        } @else {
          <p class="mt-4 text-sm text-fg-2">
            <a class="link" [routerLink]="workspaces.home" i18n>Choose a workspace first</a>
          </p>
        }
      </div>
    }
  `,
})
export class ApiKeysPage {
  /** The scopes of `AddApiKeys`, in its order, with the ones this person can't give a key now marked `disabled`. */
  readonly permissions = input.required<readonly ApiKeyPermission[]>();
  /** The path of a GET request that works with any key, for the example with curl. `{slug}` is the workspace's. */
  readonly example = input.required<string>();
  /** The feature of the plan that keys need, if they need one. */
  readonly feature = input<string>();
  /** What a key acts as and can reach here, when there is more to say than that it acts as the person. */
  readonly description = input<string>();

  protected readonly workspaces = inject(Workspaces);
  private readonly http = inject(HttpClient);
  protected readonly connect =
    inject(PLATFORM_CONFIG).customization.features['connectors'] !== false;

  protected readonly slug = computed(() => this.workspaces.current()?.slug ?? null);
  /** Depends on the address alone: a list of workspaces that is read again must not close a dialog with a new key. */
  protected readonly source = computed<ApiKeySource | null>(() => {
    const slug = this.slug();
    if (slug === null) return null;
    const url = `/api/workspaces/${encodeURIComponent(slug)}/api-keys`;
    return {
      list: async () =>
        (await firstValueFrom(this.http.get<{ items: ApiKey[] }>(url, inlineErrors()))).items,
      create: async (draft) =>
        (await firstValueFrom(this.http.post<{ secret: string }>(url, draft, inlineErrors())))
          .secret,
      revoke: (id) =>
        firstValueFrom(this.http.delete(`${url}/${encodeURIComponent(id)}`, inlineErrors())),
    };
  });

  protected readonly disabledReason = computed(() => {
    const feature = this.feature();
    return this.workspaces.included() && (!feature || this.workspaces.hasFeature(feature))
      ? undefined
      : $localize`This workspace's plan doesn't include API keys. You can still revoke the ones it has.`;
  });

  protected label(workspace: Workspace): string {
    return workspace.kind === 'Personal' ? $localize`Personal` : workspace.name;
  }
}
