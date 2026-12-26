import { HttpClient } from '@angular/common/http';
import { Component, type OnInit, computed, inject, input, output } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { inlineErrors } from '@jagveerllc/platform/http';
import { LoadMore, type Page, pagedList } from '@jagveerllc/platform/lists';
import { Dialog, LoadErrorComponent } from '@jagveerllc/platform/ui';
import type { ProfileSummary } from './profile';
import { ProfileName } from './profile-name';

/** Who follows someone, or whom they follow. */
@Component({
  selector: 'app-follow-list',
  imports: [Dialog, LoadErrorComponent, LoadMore, ProfileName],
  template: `
    <app-dialog [heading]="title()" panelClass="max-w-md" (closed)="closed.emit()">
      <div class="dialog-body">
        @if (list.error(); as error) {
          <app-load-error
            compact
            message="Could not load the list."
            i18n-message
            [detail]="error"
            (retry)="list.load()"
          />
        } @else if (list.items().length) {
          <ul #items class="space-y-3">
            @for (profile of list.items(); track profile.id) {
              <li class="flex">
                <app-profile-name [profile]="profile" (click)="open($event)" />
              </li>
            }
          </ul>
          <app-load-more [list]="list" [within]="items" [quiet]="true" />
        } @else if (list.loading()) {
          <p class="flex items-center gap-2 text-sm text-fg-3" role="status">
            <span class="spinner spinner-sm" aria-hidden="true"></span>
            <ng-container i18n>Loading…</ng-container>
          </p>
        } @else {
          <p class="text-sm text-fg-2" i18n>Nobody here.</p>
        }
      </div>
    </app-dialog>
  `,
})
export class FollowList implements OnInit {
  readonly handle = input.required<string>();
  readonly kind = input.required<'followers' | 'following'>();
  readonly closed = output<void>();

  private readonly http = inject(HttpClient);
  protected readonly title = computed(() =>
    this.kind() === 'followers'
      ? $localize`Followers of @${this.handle()}:handle:`
      : $localize`Followed by @${this.handle()}:handle:`
  );
  protected readonly list = pagedList<ProfileSummary>({
    fetch: (cursor) =>
      firstValueFrom(
        this.http.get<Page<ProfileSummary>>(
          `/api/profiles/${encodeURIComponent(this.handle())}/${this.kind()}`,
          { params: cursor ? { cursor } : {}, ...inlineErrors() }
        )
      ),
    noun: [$localize`person`, $localize`people`],
  });

  ngOnInit(): void {
    void this.list.load();
  }

  /** The page behind it changes. In a new tab, the list stays. */
  protected open(event: MouseEvent): void {
    if (event.defaultPrevented) this.closed.emit();
  }
}
