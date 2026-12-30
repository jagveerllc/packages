import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  type IsActiveMatchOptions,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import type { AccountPage } from '@jagveerllc/platform/config';
import { type SettingsLink, SettingsLinks, Workspaces } from '@jagveerllc/platform/shell';
import { filter } from 'rxjs';
import type { SettingsMenu } from './settings-routes';

interface Group {
  name: string;
  pages: readonly SettingsLink[];
  /** Pages of the account center. */
  account: readonly { label: string; href: string }[];
}

/** Of a page whose address is the start of another's, such as the general one. */
const EXACT: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'ignored',
  fragment: 'ignored',
  matrixParams: 'ignored',
};

/** The frame of the settings: every page of them on the left, the open one beside it. */
@Component({
  selector: 'app-settings-layout',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="page gap-10 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
      <div class="mb-6 lg:mb-0">
        <button
          type="button"
          class="btn btn-secondary w-full justify-between lg:hidden"
          aria-controls="settings-nav"
          [attr.aria-expanded]="open()"
          (click)="open.set(!open())"
          data-testid="settings-menu"
        >
          {{ menu?.label ?? allSettings }}
          <svg
            class="size-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              [attr.d]="open() ? 'M19.5 15.75l-7.5-7.5-7.5 7.5' : 'M4.5 8.25l7.5 7.5 7.5-7.5'"
            />
          </svg>
        </button>
        <nav
          id="settings-nav"
          class="space-y-6 max-lg:mt-2 max-lg:rounded-xl max-lg:border max-lg:border-line max-lg:p-3 lg:sticky lg:top-24"
          [class.max-lg:hidden]="!open()"
          [attr.aria-label]="menu?.label ?? settings"
          data-testid="settings-nav"
        >
          @for (group of groups(); track $index) {
            <div>
              <p class="mb-1 truncate px-3 eyebrow" [id]="'settings-group-' + $index">
                {{ group.name }}
              </p>
              <ul class="space-y-0.5" [attr.aria-labelledby]="'settings-group-' + $index">
                @for (page of group.pages; track page.label) {
                  <li>
                    <a
                      class="nav-link flex w-full max-lg:h-10"
                      [routerLink]="page.link"
                      routerLinkActive="nav-link-active"
                      [routerLinkActiveOptions]="page.exact ? exact : { exact: false }"
                      ariaCurrentWhenActive="page"
                      >{{ page.label }}</a
                    >
                  </li>
                }
                @for (page of group.account; track page.label) {
                  <li>
                    <a
                      class="nav-link flex w-full gap-2 max-lg:h-10"
                      rel="noreferrer"
                      [href]="page.href"
                      >{{ page.label }}
                      <svg
                        class="size-3.5 text-fg-3"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="1.6"
                        aria-hidden="true"
                      >
                        <path
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          d="M4.5 19.5l15-15m0 0H8.25m11.25 0v11.25"
                        />
                      </svg>
                    </a>
                  </li>
                }
              </ul>
            </div>
          }
        </nav>
      </div>
      <div class="settings-body"><router-outlet /></div>
    </div>
  `,
})
export class SettingsLayout {
  private readonly auth = inject(AuthService);
  private readonly links = inject(SettingsLinks);
  private readonly workspaces = inject(Workspaces);
  protected readonly menu = inject(ActivatedRoute).snapshot.data['menu'] as
    SettingsMenu | undefined;
  protected readonly settings = $localize`Settings`;
  protected readonly allSettings = $localize`All settings`;
  protected readonly exact = EXACT;
  protected readonly open = signal(false);

  protected readonly groups = computed<Group[]>(() => {
    const workspace = this.workspaces.current();
    const pages = [...this.links.person(), ...this.links.workspace()];
    const person: Group = {
      name: this.auth.isAuthenticated() ? $localize`You` : $localize`This browser`,
      pages: this.links.person().filter((page) => !page.group),
      account: this.auth.isAuthenticated()
        ? this.account({ account: $localize`Account`, email: $localize`Email` })
        : [],
    };
    const own: Group[] = workspace
      ? [
          {
            name: workspace.name,
            pages: this.links.workspace().filter((page) => !page.group),
            account: this.account({
              manageWorkspace: $localize`Members`,
              billing: $localize`Billing`,
              usage: $localize`Usage`,
            }),
          },
        ]
      : [];
    const names = new Set(pages.flatMap((page) => page.group ?? []));
    return [
      ...(this.menu?.workspaceFirst ? [...own, person] : [person, ...own]),
      ...[...names].map((name) => ({
        name,
        pages: pages.filter((page) => page.group === name),
        account: [],
      })),
    ];
  });

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => this.open.set(false));
  }

  /** What Accounts keeps for every app. None in the account center itself. */
  private account(pages: Partial<Record<AccountPage, string>>): { label: string; href: string }[] {
    return Object.entries(pages).flatMap(([page, label]) => {
      const href = this.workspaces.accountUrl(page as AccountPage);
      return href ? [{ label, href }] : [];
    });
  }
}
