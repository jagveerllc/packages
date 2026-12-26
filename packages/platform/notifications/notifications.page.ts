import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink, type UrlTree } from '@angular/router';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { RegionDatePipe, RelativeTimePipe } from '@jagveerllc/platform/i18n';
import { LoadMore, type Page, pagedList } from '@jagveerllc/platform/lists';
import { SettingsLinks } from '@jagveerllc/platform/shell';
import { Announcer, LoadErrorComponent, initial } from '@jagveerllc/platform/ui';
import { firstValueFrom } from 'rxjs';
import { Notifications } from './notifications';
import { notificationWords } from './words';

/** One more view of the list, such as only mentions and replies. */
export interface NotificationFilter {
  /** In the page's address: `?show=mentions`. */
  readonly id: string;
  readonly label: string;
  /** The server's names for the kinds it shows. */
  readonly kinds: readonly string[];
}

/** `NotificationItem` of the server. */
interface Item {
  readonly id: string;
  readonly text: string;
  readonly createdAt: string;
  readonly readAt: string | null;
  readonly by?: string | null;
  readonly quote?: string | null;
  readonly place?: string | null;
  readonly url?: string | null;
}

/**
 * What happened that is about the person. Opening the page clears the number in the bar, and an entry stays marked until
 * the person opens it. Use it as a route:
 *
 * `{ path: 'notifications', title: 'Notifications', component: NotificationsPage, data: { emptyText: '…' } }`
 */
@Component({
  selector: 'app-notifications-page',
  imports: [LoadErrorComponent, LoadMore, RegionDatePipe, RelativeTimePipe, RouterLink],
  template: `
    <div class="page page-narrow">
      <div class="page-header">
        <div>
          <h1 class="page-title">{{ words.title }}</h1>
          @if (subtitle(); as text) {
            <p class="page-subtitle">{{ text }}</p>
          }
        </div>
        <div class="page-actions">
          @if (settings) {
            <a
              class="btn btn-secondary"
              [routerLink]="settings"
              data-testid="notification-settings"
              >{{ words.settings }}</a
            >
          }
          @if (list.items().length) {
            <button
              type="button"
              class="btn btn-secondary"
              (click)="readAll()"
              data-testid="notifications-read-all"
            >
              {{ words.readAll }}
            </button>
          }
        </div>
      </div>

      <nav class="tabs mb-4" [attr.aria-label]="words.show">
        @for (tab of tabs(); track tab.id) {
          <a
            class="tab"
            routerLink="."
            [queryParams]="{ show: tab.id || null }"
            [class.tab-active]="tab.id === shown().id"
            [attr.aria-current]="tab.id === shown().id ? 'page' : null"
            [attr.data-testid]="'notifications-' + (tab.id || 'all')"
            >{{ tab.label }}</a
          >
        }
      </nav>

      @if (failed(); as text) {
        <p class="notice notice-danger mb-4" role="alert">{{ text }}</p>
      }
      @if (notifications.count() && !list.loading() && !list.error()) {
        <button
          type="button"
          class="btn btn-secondary btn-sm mb-4 w-full"
          (click)="load(true)"
          data-testid="notifications-new"
        >
          {{ words.showNew(notifications.count()) }}
        </button>
      }

      @if (list.error(); as text) {
        <app-load-error
          [message]="words.loadFailed"
          [detail]="text"
          [busy]="list.loading()"
          (retry)="load()"
        />
      } @else if (list.items().length) {
        <ul class="card-flush" data-testid="notifications" #rows>
          @for (item of list.items(); track item.id) {
            <li
              class="list-row relative items-start gap-3"
              [class.bg-surface-2]="!item.readAt"
              data-testid="notification"
            >
              <span class="avatar mt-0.5 size-8 shrink-0" aria-hidden="true">
                @if (item.by) {
                  {{ initial(item.by) }}
                } @else {
                  <svg
                    class="size-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    stroke-width="1.6"
                  >
                    <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="bell" />
                  </svg>
                }
              </span>
              <div class="min-w-0 flex-1 text-sm">
                <p class="break-words text-fg" [class.font-medium]="!item.readAt">
                  @if (!item.readAt) {
                    <span class="sr-only">{{ words.isNew }}: </span>
                  }
                  @if (item.url) {
                    <!-- The whole row opens it. -->
                    <a
                      class="after:absolute after:inset-0 hover:underline"
                      [routerLink]="route(item.url)"
                      (click)="read(item)"
                      >{{ item.text }}</a
                    >
                  } @else {
                    {{ item.text }}
                  }
                </p>
                @if (item.quote; as quote) {
                  <p class="mt-1 line-clamp-3 break-words text-fg-2">{{ quote }}</p>
                }
                <p class="mt-1 text-xs text-fg-3">
                  @if (item.place; as place) {
                    {{ place }} ·
                  }
                  <time
                    [attr.datetime]="item.createdAt"
                    [title]="item.createdAt | regionDate: 'dateTime'"
                    >{{ item.createdAt | relativeTime }}</time
                  >
                </p>
              </div>
              @if (!item.readAt) {
                <span
                  class="mt-2 size-2 shrink-0 rounded-full bg-accent-fg forced-colors:bg-[Highlight]"
                  aria-hidden="true"
                ></span>
              }
            </li>
          }
        </ul>
        <app-load-more [list]="list" [within]="rows" />
      } @else if (list.loading()) {
        <p class="sr-only" role="status">{{ words.loading }}</p>
        <div class="card-flush" aria-hidden="true">
          @for (row of [1, 2, 3]; track row) {
            <div class="list-row">
              <div class="skeleton size-8 rounded-full"></div>
              <div class="flex-1 space-y-2">
                <div class="skeleton h-4 w-56 max-w-full"></div>
                <div class="skeleton h-3 w-24"></div>
              </div>
            </div>
          }
        </div>
      } @else {
        <div class="panel empty-state" data-testid="notifications-empty">
          <h2 class="empty-title">
            {{ shown().id === 'unread' ? words.emptyUnread : words.empty }}
          </h2>
          @if (emptyText(); as text) {
            <p class="empty-text">{{ text }}</p>
          }
        </div>
      }
    </div>
  `,
})
export class NotificationsPage {
  // Without defaults: the router sets what a route has no data for to undefined.
  readonly subtitle = input<string>();
  /** What will be here, for somebody who has none yet. */
  readonly emptyText = input<string>();
  /** Views beside All and Unread. */
  readonly filters = input<readonly NotificationFilter[]>();
  /** `?show=` of the address. */
  readonly show = input<string>();

  protected readonly notifications = inject(Notifications);
  protected readonly words = notificationWords();
  /** Where people say what they hear about, when this app has the page. */
  protected readonly settings = inject(SettingsLinks)
    .person()
    .find(({ link }) => [link].flat().at(-1) === 'notifications')?.link;
  protected readonly failed = signal('');
  protected readonly tabs = computed<readonly NotificationFilter[]>(() => [
    { id: '', label: this.words.all, kinds: [] },
    { id: 'unread', label: this.words.unread, kinds: [] },
    ...(this.filters() ?? []),
  ]);
  protected readonly shown = computed(
    () => this.tabs().find((tab) => tab.id === this.show()) ?? this.tabs()[0]
  );
  protected readonly initial = initial;
  protected readonly bell =
    'M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0';

  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly announcer = inject(Announcer);
  protected readonly list = pagedList<Item>({
    fetch: (cursor) =>
      firstValueFrom(
        this.http.get<Page<Item>>('/api/notifications', {
          params: {
            ...(cursor && { cursor }),
            ...(this.shown().id === 'unread' && { unread: true }),
            ...(this.shown().kinds.length && { kind: this.shown().kinds.join(',') }),
          },
          ...inlineErrors(),
        })
      ),
    noun: [$localize`notification`, $localize`notifications`],
  });

  constructor() {
    effect(() => {
      this.shown();
      untracked(() => void this.load());
    });
  }

  protected async load(keep = false): Promise<void> {
    if (await this.list.load({ keep })) await this.notifications.seen();
  }

  /** The server writes an address of this app, with its query and fragment. */
  protected route(url: string): UrlTree {
    return this.router.parseUrl(url);
  }

  protected read(item: Item): void {
    if (item.readAt) return;
    this.list.replace(item.id, { ...item, readAt: new Date().toISOString() });
    // When this fails it is marked again the next time, which needs no message now.
    this.http
      .post('/api/notifications/read', { ids: [item.id] }, inlineErrors())
      .subscribe({ error: () => undefined });
  }

  protected readAll(): void {
    this.failed.set('');
    this.http.post('/api/notifications/read', {}, inlineErrors()).subscribe({
      next: () => {
        const readAt = new Date().toISOString();
        this.list.items.update((items) =>
          items.map((item) => (item.readAt ? item : { ...item, readAt }))
        );
        this.announcer.announce(this.words.allRead);
      },
      error: (error: unknown) => this.failed.set(errorMessage(error)),
    });
  }
}
