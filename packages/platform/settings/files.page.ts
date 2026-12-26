import { HttpClient } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { inlineErrors } from '@jagveerllc/platform/http';
import { formatBytes, formatDate } from '@jagveerllc/platform/i18n';
import { LimitMeter, LimitNotice, Workspaces } from '@jagveerllc/platform/shell';

/** What a workspace's files take of its plan, as the app's server answers it (`DownloadMeter.UsageAsync`). */
interface FilesUsage {
  storedBytes: number;
  /** This month, in UTC. */
  downloadedBytes: number;
  /** When the next month starts. */
  downloadsResetAt: string;
}

/** The page of `filesPage()`. */
@Component({
  selector: 'app-files-usage-page',
  imports: [LimitMeter, LimitNotice],
  template: `
    <div class="page-header">
      <div>
        <h1 class="page-title" i18n>Files</h1>
        <p class="page-subtitle">{{ workspaces.current()?.name }}</p>
      </div>
    </div>
    @if (usage.error()) {
      <p class="notice notice-danger" role="alert" data-testid="files-error">
        <ng-container i18n>We couldn't load this.</ng-container>
        <button type="button" class="link" (click)="usage.reload()" i18n>Try again</button>
      </p>
    } @else if (usage.value(); as used) {
      <div class="space-y-4">
        <app-limit-notice
          [what]="storage() === 0 ? words.storage : words.ofStorage"
          [used]="used.storedBytes"
          [limit]="storage()"
          [format]="format"
        />
        <app-limit-notice
          [what]="downloads() === 0 ? words.downloads : words.ofDownloads"
          [used]="used.downloadedBytes"
          [limit]="downloads()"
          [format]="format"
        />
        <section class="card space-y-4" data-testid="files-usage">
          <app-limit-meter
            label="Storage"
            i18n-label
            [used]="used.storedBytes"
            [limit]="storage() || null"
            [format]="format"
          />
          <app-limit-meter
            label="Downloads this month"
            i18n-label
            [used]="used.downloadedBytes"
            [limit]="downloads() || null"
            [format]="format"
          />
          <p class="text-sm text-fg-2">
            {{ counts }}
            @if (downloads()) {
              <ng-container i18n>
                At the limit for downloads, people outside the workspace can't open its files until
                {{
                  resets()  // i18n(ph="date")
                }}. Members still can, up to twice the limit.
              </ng-container>
            }
          </p>
        </section>
      </div>
    } @else {
      <div class="flex justify-center py-12" role="status">
        <div class="spinner text-accent-fg" aria-hidden="true"></div>
        <span class="sr-only" i18n>Loading</span>
      </div>
    }
  `,
})
export class FilesUsagePage {
  private readonly http = inject(HttpClient);
  private readonly data = inject(ActivatedRoute).snapshot.data;
  protected readonly workspaces = inject(Workspaces);
  protected readonly counts = this.data['counts'] as string;
  protected readonly format = formatBytes;
  protected readonly words = {
    storage: $localize`storage`,
    downloads: $localize`downloads`,
    ofStorage: $localize`of storage`,
    ofDownloads: $localize`of downloads`,
  };
  protected readonly usage = rxResource({
    params: () => this.workspaces.current()?.slug,
    stream: ({ params: slug }) =>
      this.http.get<FilesUsage>(
        `/api/workspaces/${encodeURIComponent(slug)}/files/usage`,
        inlineErrors()
      ),
  });
  protected readonly storage = computed(() =>
    bytes(this.workspaces.current()?.entitlements.limits[this.data['storage'] as string] ?? null)
  );
  /** As on the server, a plan that doesn't name this one has none. */
  protected readonly downloads = computed(() =>
    bytes(this.workspaces.current()?.entitlements.limits['monthly_delivery_mb'] ?? null)
  );
  protected readonly resets = computed(() =>
    formatDate(this.usage.value()?.downloadsResetAt, {
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    })
  );
}

function bytes(mb: number | null): number | null {
  return mb === null ? null : mb * 1024 * 1024;
}
