import { Component, computed, inject, input } from '@angular/core';
import { formatNumber } from '@jagveerllc/platform/i18n';
import { Workspaces } from './workspaces';

/** From these shares of a limit on the person is told, more clearly each time. */
const NOTICE = 0.7;
const WARNING = 0.85;

function share(used: number, limit: number | null): number {
  if (limit === null) return 0;
  return limit <= 0 ? 1 : Math.min(1, Math.max(0, used) / limit);
}

/** "1.2 GB of 2 GB used" with a bar. `<app-limit-meter label="Storage" [used]="used" [limit]="limit" [format]="bytes" />` */
@Component({
  selector: 'app-limit-meter',
  host: { class: 'block' },
  template: `
    <div class="flex items-baseline justify-between gap-3 text-sm">
      <span class="font-medium text-fg" [id]="labelId">{{ label() }}</span>
      <span class="text-fg-2 tabular-nums">{{ text() }}</span>
    </div>
    @if (limit() !== null) {
      <div
        class="mt-2 h-2 overflow-hidden rounded-full bg-surface-3 forced-colors:border forced-colors:border-current"
        role="meter"
        [attr.aria-labelledby]="labelId"
        aria-valuemin="0"
        aria-valuemax="100"
        [attr.aria-valuenow]="percent()"
        [attr.aria-valuetext]="text()"
      >
        <div
          class="h-full rounded-full forced-colors:bg-[Highlight]"
          [class]="color()"
          [style.width.%]="percent()"
        ></div>
      </div>
    }
  `,
})
export class LimitMeter {
  private static next = 0;
  readonly label = input.required<string>();
  readonly used = input.required<number>();
  /** Null is unlimited, as `Workspaces.limit()` answers it. */
  readonly limit = input.required<number | null>();
  readonly format = input<(value: number) => string>(formatNumber);
  protected readonly labelId = `limit-meter-${++LimitMeter.next}`;
  protected readonly percent = computed(() => Math.round(share(this.used(), this.limit()) * 100));
  protected readonly text = computed(() => {
    const limit = this.limit();
    const used = this.format()(this.used());
    return limit === null
      ? $localize`${used}:used: used`
      : $localize`${used}:used: of ${this.format()(limit)}:limit: used`;
  });
  protected readonly color = computed(() => {
    const part = share(this.used(), this.limit());
    return part >= 1 ? 'bg-danger' : part >= WARNING ? 'bg-warning' : 'bg-accent';
  });
}

/**
 * Tells people about a limit before they meet it: from 70 % on, as a warning from 85 % on, and when it is reached.
 * `<app-limit-notice what="simulations" [used]="count()" [limit]="workspaces.limit('simulations')" />`
 */
@Component({
  selector: 'app-limit-notice',
  host: { class: 'block empty:hidden' },
  template: `
    @if (level(); as level) {
      <div
        class="notice flex-wrap items-center justify-between gap-3"
        [class]="level"
        data-testid="limit-notice"
      >
        <span>{{ text() }}</span>
        @if (workspaces.canManage()) {
          @if (workspaces.accountUrl('upgrade'); as href) {
            <a class="btn btn-secondary btn-sm" rel="noreferrer" [href]="href" i18n>Upgrade</a>
          }
        } @else {
          <span class="text-fg-2" i18n>An Owner or Admin can upgrade the plan.</span>
        }
      </div>
    }
  `,
})
export class LimitNotice {
  protected readonly workspaces = inject(Workspaces);
  /** What is limited, in the plural and in lower case. */
  readonly what = input.required<string>();
  readonly used = input.required<number>();
  readonly limit = input.required<number | null>();
  readonly format = input<(value: number) => string>(formatNumber);
  protected readonly level = computed(() => {
    const part = share(this.used(), this.limit());
    if (part >= 1) return 'notice-danger';
    if (part >= WARNING) return 'notice-warning';
    return part >= NOTICE ? 'notice-info' : null;
  });
  protected readonly text = computed(() => {
    const limit = this.limit() ?? 0;
    if (limit <= 0) return $localize`This workspace's plan doesn't include ${this.what()}:things:.`;
    const all = this.format()(limit);
    return this.used() >= limit
      ? $localize`This workspace has used all ${all}:limit: ${this.what()}:things: of its plan.`
      : $localize`This workspace has used ${this.format()(this.used())}:used: of ${all}:limit: ${this.what()}:things:.`;
  });
}
