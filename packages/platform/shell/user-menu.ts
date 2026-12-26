import {
  Component,
  InjectionToken,
  type Signal,
  computed,
  inject,
  input,
  model,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { BugReports, bugReportLabel } from '@jagveerllc/platform/bug-reports';
import type { AccountPage } from '@jagveerllc/platform/config';
import { MenuKeysDirective, initial } from '@jagveerllc/platform/ui';
import { HomeScreen, homeScreenLabel } from './home-screen';
import { reaches } from './routes';
import { SETTINGS_PATH } from './settings-links';
import { Workspaces } from './workspaces';

/** A page of the app in the person's menu. */
export interface UserMenuItem {
  label: string;
  link: string | readonly string[];
  /** The `d` of a 24 by 24 outline icon's path. */
  icon: string;
  testId?: string;
}

/** The signed-in person as others see them. */
export interface SignedInProfile {
  /** Without the `@`. Null until they have chosen one. */
  handle: string | null;
  name: string | null;
  /** The address of their picture. */
  picture: string | null;
}

/** `provideProfiles()` of `@jagveerllc/platform/profiles` fills it, and the menu shows the profile and links to it. */
export const SIGNED_IN_PROFILE = new InjectionToken<Signal<SignedInProfile | null>>(
  'SIGNED_IN_PROFILE'
);

const PERSON =
  'M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.5 20.118a7.5 7.5 0 0115 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.5-1.632z';
const COG =
  'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z M15 12a3 3 0 11-6 0 3 3 0 016 0z';
const PHONE =
  'M10.5 1.5H8.25A2.25 2.25 0 006 3.75v16.5a2.25 2.25 0 002.25 2.25h7.5A2.25 2.25 0 0018 20.25V3.75a2.25 2.25 0 00-2.25-2.25H13.5m-3 0V3h3V1.5m-3 0h3m-3 18.75h3';
const BUG =
  'M12 12.75c1.148 0 2.278.08 3.383.237 1.037.146 1.866.966 1.866 2.013 0 3.728-2.35 6.75-5.25 6.75S6.75 18.728 6.75 15c0-1.046.83-1.867 1.866-2.013A24.204 24.204 0 0112 12.75zm0 0c2.883 0 5.647.508 8.207 1.44a23.91 23.91 0 01-1.152 6.06M12 12.75c-2.883 0-5.647.508-8.208 1.44.125 2.104.52 4.136 1.153 6.06M12 12.75a2.25 2.25 0 002.248-2.354M12 12.75a2.25 2.25 0 01-2.248-2.354M12 8.25c.995 0 1.971-.08 2.922-.236.403-.066.74-.358.795-.762a3.778 3.778 0 00-.399-2.25M12 8.25c-.995 0-1.97-.08-2.922-.236-.402-.066-.74-.358-.795-.762a3.734 3.734 0 01.4-2.253M12 8.25a2.25 2.25 0 00-2.248 2.146M12 8.25a2.25 2.25 0 012.248 2.146M8.683 5a6.032 6.032 0 01-1.155-1.002c.07-.63.27-1.222.574-1.747m.581 2.749A3.75 3.75 0 0115.318 5m0 0c.427-.283.815-.62 1.155-.999a4.471 4.471 0 00-.575-1.752M4.921 6a24.048 24.048 0 00-.392 3.314c1.668.546 3.416.914 5.223 1.082M19.08 6c.205 1.08.337 2.187.392 3.314a23.882 23.882 0 01-5.223 1.082';
const OUTSIDE =
  'M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25';
const LEAVE =
  'M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9';

let nextMenuId = 0;

/** The signed-in person's menu: the profile, the app's own items, the settings, the home screen, a bug report, the account center's pages, signing out. */
@Component({
  selector: 'app-user-menu',
  imports: [RouterLink, MenuKeysDirective],
  host: { class: 'relative block shrink-0' },
  template: `
    <button
      type="button"
      #opener
      (click)="open.set(!open())"
      (keydown.arrowdown)="open.set(true); $event.preventDefault()"
      [attr.aria-controls]="open() ? menuId : null"
      class="flex w-full items-center gap-2 rounded-lg py-1 pr-2 pl-1 text-sm text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg"
      [attr.aria-expanded]="open()"
      aria-haspopup="menu"
      data-testid="user-menu"
    >
      <span class="avatar size-7 shrink-0" aria-hidden="true">
        @if (person()?.picture ?? auth.avatarUrl(); as url) {
          <img [src]="url" alt="" class="size-full object-cover" />
        } @else {
          {{ letter() }}
        }
      </span>
      <!-- Named by its text, so that the visible name is part of the accessible one. -->
      <span class="sr-only" i18n>Account menu: {{ shownName() }}</span>
      <span [class]="nameClass()" aria-hidden="true">{{ shownName() }}</span>
    </button>
    @if (open()) {
      <div
        class="menu w-60 max-h-[calc(100dvh-5rem)] max-w-[calc(100vw-2rem)] overflow-y-auto"
        [class]="placement() === 'below' ? 'right-0 mt-2' : 'bottom-full left-0 mb-2'"
        role="menu"
        aria-label="Account"
        i18n-aria-label
        [id]="menuId"
        [appMenuKeys]="opener"
        (closeMenu)="open.set(false)"
      >
        <div class="px-3 pt-2 pb-2.5">
          <p class="truncate text-sm font-medium text-fg">{{ shownName() }}</p>
          @if ((person()?.name ? handle() : null) ?? auth.email(); as text) {
            <p class="truncate text-xs text-fg-3">{{ text }}</p>
          }
        </div>
        <div class="menu-separator"></div>
        @for (item of links(); track item.label) {
          <a
            [routerLink]="item.link"
            (click)="open.set(false)"
            class="menu-item"
            role="menuitem"
            [attr.data-testid]="item.testId"
          >
            <svg
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="item.icon" />
            </svg>
            {{ item.label }}
          </a>
        }
        @if (homeScreen.possible()) {
          <button
            type="button"
            (click)="opener.focus(); open.set(false); homeScreen.add()"
            class="menu-item"
            role="menuitem"
            data-testid="user-menu-home-screen"
          >
            <svg
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="phone" />
            </svg>
            {{ homeScreenLabel }}
          </button>
        }
        @if (bugReports.possible()) {
          <button
            type="button"
            (click)="opener.focus(); open.set(false); bugReports.start()"
            class="menu-item"
            role="menuitem"
            data-testid="user-menu-bug-report"
          >
            <svg
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="bug" />
            </svg>
            {{ bugReportLabel }}
          </button>
        }
        @if (links().length || homeScreen.possible() || bugReports.possible()) {
          <div class="menu-separator"></div>
        }
        @let pages = accountPages();
        @for (item of pages; track item.page) {
          <a
            rel="noreferrer"
            [href]="item.href"
            (click)="open.set(false)"
            class="menu-item"
            role="menuitem"
            [attr.data-testid]="'user-menu-' + item.page"
          >
            <svg
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="1.6"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="outside" />
            </svg>
            {{ item.label }}
          </a>
        }
        @if (pages.length) {
          <div class="menu-separator"></div>
        }
        <button
          type="button"
          (click)="signOut()"
          class="menu-item"
          role="menuitem"
          data-testid="sign-out"
        >
          <svg
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="leave" />
          </svg>
          <ng-container i18n>Sign out</ng-container>
        </button>
      </div>
    }
  `,
})
export class UserMenu {
  protected readonly auth = inject(AuthService);
  protected readonly workspaces = inject(Workspaces);
  protected readonly homeScreen = inject(HomeScreen);
  protected readonly bugReports = inject(BugReports);
  private readonly router = inject(Router);
  protected readonly person =
    inject(SIGNED_IN_PROFILE, { optional: true }) ?? computed<SignedInProfile | null>(() => null);

  /** Pages only this app has, such as the person's profile. */
  readonly items = input<readonly UserMenuItem[]>([]);
  /** `above` for a menu at the bottom of a sidebar. */
  readonly placement = input<'below' | 'above'>('below');
  /** How the button shows the name. */
  readonly nameClass = input('hidden max-w-40 truncate xl:inline');
  readonly open = model(false);

  protected readonly menuId = `user-menu-${++nextMenuId}`;
  protected readonly homeScreenLabel = homeScreenLabel();
  protected readonly bugReportLabel = bugReportLabel();
  protected readonly phone = PHONE;
  protected readonly bug = BUG;
  protected readonly outside = OUTSIDE;
  protected readonly leave = LEAVE;
  protected readonly handle = computed(() => {
    const handle = this.person()?.handle;
    return handle ? `@${handle}` : null;
  });
  protected readonly shownName = computed(
    () => this.person()?.name ?? this.handle() ?? this.auth.displayName()
  );
  protected readonly letter = computed(() => initial(this.shownName()));
  protected readonly links = computed<readonly UserMenuItem[]>(() => [
    ...(this.person()?.handle
      ? [
          {
            label: $localize`Your profile`,
            link: ['/u', this.person()!.handle!],
            icon: PERSON,
            testId: 'user-menu-profile',
          },
        ]
      : []),
    ...this.items(),
    ...(reaches(this.router.config, SETTINGS_PATH)
      ? [
          {
            label: $localize`Settings`,
            link: `/${SETTINGS_PATH}`,
            icon: COG,
            testId: 'user-menu-settings',
          },
        ]
      : []),
  ]);

  /** None in the account center itself. The addresses lead back to the page that is open now. */
  protected accountPages(): { page: AccountPage; label: string; href: string }[] {
    const pages: { page: AccountPage; label: string }[] = [
      { page: 'account', label: $localize`Account` },
      { page: 'billing', label: $localize`Billing` },
      { page: 'usage', label: $localize`Usage` },
    ];
    return pages.flatMap((item) => {
      const href = this.workspaces.accountUrl(item.page);
      return href ? [{ ...item, href }] : [];
    });
  }

  protected signOut(): void {
    this.open.set(false);
    void this.auth.logout();
  }
}
