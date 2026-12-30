import {
  Component,
  DOCUMENT,
  type ElementRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type IsActiveMatchOptions,
  NavigationEnd,
  type Params,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import {
  AppLogo,
  PLATFORM_CONFIG,
  type PlatformConfig,
  navigationItems,
} from '@jagveerllc/platform/config';
import { HomeScreen, HomeScreenSuggestion, homeScreenLabel } from './home-screen';
import { InstanceFooter } from './instance-footer';
import { pageLayout } from './page-layout';
import { UserMenu, type UserMenuItem } from './user-menu';
import { WorkspaceSwitcher } from './workspace-switcher';
import { Workspaces, keepWorkspace } from './workspaces';

/** A page in the app bar. */
export interface NavItem {
  label: string;
  link: string | readonly string[];
  queryParams?: Params;
  /** What the instance's `Navigation:Order` and `Navigation:Hidden` call it. Default: the link's last part. */
  key?: string;
  /** Marked as open on this address only, not on the pages below it. */
  exact?: boolean;
  /** A number to look at, such as what is new. Zero shows nothing. */
  badge?: number;
  /** What the number counts, for screen readers. Default "new". */
  badgeLabel?: string;
  /** More words that `<app-command-palette>` finds it by. */
  keywords?: string;
  testId?: string;
}

/** The pages this instance shows, in its order. */
export function shownPages(config: PlatformConfig, nav: readonly NavItem[]): NavItem[] {
  return navigationItems(
    config.customization,
    nav,
    (item) => item.key ?? [item.link].flat().join('/').split('/').pop() ?? ''
  );
}

const EXACT: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'ignored',
  fragment: 'ignored',
  matrixParams: 'ignored',
};

/**
 * The frame of an app: the bar with the product, the workspace, the pages and the person's menu; the page; the footer.
 * Its route is the parent of every page that has the bar:
 *
 * `<app-shell [nav]="nav()" />` in a component that lists the pages the person may open. What is inside the element
 * stays between the page and the footer, such as a player that goes on while pages change. An element with
 * `appbarTools` goes into the bar, and one with `pageNotice` above every page.
 */
@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    AppLogo,
    HomeScreenSuggestion,
    InstanceFooter,
    WorkspaceSwitcher,
    UserMenu,
  ],
  host: {
    // dvh, not vh, so nothing runs under a phone browser's bars.
    '[class]': "full() ? 'flex h-dvh flex-col' : 'flex min-h-dvh flex-col'",
    '(document:keydown.escape)': 'escape()',
    '(document:click)': 'closeOutside($event.target)',
    '(window:resize)': 'resized()',
  },
  template: `
    <a
      class="skip-link btn btn-primary"
      [attr.inert]="quiet() ? '' : null"
      href="#main-content"
      (click)="$event.preventDefault(); main.focus()"
      i18n
      >Skip to content</a
    >
    <header #header class="appbar" [attr.inert]="quiet() ? '' : null">
      <div class="appbar-inner max-w-none">
        <a [routerLink]="home()" class="appbar-brand" [attr.aria-label]="homeLabel">
          <app-logo class="size-7" />
          <span class="hidden sm:inline lg:hidden xl:inline">{{ app.name }}</span>
        </a>

        @if (auth.isAuthenticated()) {
          @if (workspaces.current()) {
            <span class="hidden text-fg-4 sm:inline" aria-hidden="true">/</span>
            <!-- A long workspace name gives way, not the menus. -->
            <app-workspace-switcher class="min-w-0" (click)="menuOpen.set(false)" />
          } @else {
            @switch (workspaces.status()) {
              @case ('error') {
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  (click)="workspaces.reload()"
                  data-testid="retry-workspaces"
                  i18n
                >
                  Retry workspaces
                </button>
              }
              @case ('not-ready') {
                <a [routerLink]="workspaces.home" class="nav-link" i18n>Workspace setup</a>
              }
              @case ('ready') {}
              @default {
                <span class="flex min-w-0 items-center gap-2 text-sm text-fg-3" role="status">
                  <span class="spinner spinner-sm" aria-hidden="true"></span>
                  <span class="truncate" i18n>Loading workspaces…</span>
                </span>
              }
            }
          }
        }

        <nav
          class="ml-2 hidden shrink-0 items-center gap-0.5 lg:flex lg:max-xl:[&_.nav-link]:px-1.5"
          aria-label="Main"
          i18n-aria-label
        >
          @for (item of items(); track item.label) {
            <a
              [routerLink]="item.link"
              [queryParams]="item.queryParams"
              routerLinkActive="nav-link-active"
              [routerLinkActiveOptions]="item.exact ? exact : { exact: false }"
              ariaCurrentWhenActive="page"
              class="nav-link"
              [attr.data-testid]="item.testId"
              >{{ item.label }}
              @if (item.badge) {
                <span class="badge badge-accent ml-1.5" aria-hidden="true">{{
                  item.badge > 99 ? '99+' : item.badge
                }}</span>
                <span class="sr-only">({{ item.badge }} {{ item.badgeLabel ?? unread }})</span>
              }
            </a>
          }
        </nav>

        <div class="ml-auto flex shrink-0 items-center gap-1">
          <ng-content select="[appbarTools]" />
          @if (auth.isAuthenticated()) {
            <app-user-menu
              [items]="userMenu()"
              [(open)]="userMenuOpen"
              (click)="menuOpen.set(false)"
            />
          } @else if (auth.loading()) {
            <span
              class="spinner spinner-sm text-fg-3"
              role="status"
              aria-label="Loading"
              i18n-aria-label
            ></span>
          } @else if (offerSignIn()) {
            <button
              type="button"
              class="btn btn-primary btn-sm"
              (click)="signIn()"
              [disabled]="signingIn()"
              data-testid="sign-in"
              i18n
            >
              Sign in
            </button>
          }
          @if (hasMenu()) {
            <button
              #menuButton
              type="button"
              (click)="menuOpen.set(!menuOpen())"
              class="btn btn-ghost btn-icon lg:hidden"
              [attr.aria-expanded]="menuOpen()"
              [attr.aria-controls]="menuOpen() ? 'app-menu' : null"
              aria-label="Menu"
              i18n-aria-label
              data-testid="app-menu"
            >
              <svg
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="1.6"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path
                  [attr.d]="
                    menuOpen()
                      ? 'M6 18L18 6M6 6l12 12'
                      : 'M3.75 7.5h16.5m-16.5 4.5h16.5m-16.5 4.5h16.5'
                  "
                />
              </svg>
            </button>
          }
        </div>
      </div>

      @if (menuOpen()) {
        <nav
          id="app-menu"
          class="absolute inset-x-0 top-full max-h-[calc(100dvh-3.5rem)] animate-fade overflow-y-auto border-y border-line bg-canvas px-4 py-3 shadow-pop lg:hidden"
          aria-label="Main"
          i18n-aria-label
        >
          @for (item of items(); track item.label) {
            <a
              [routerLink]="item.link"
              [queryParams]="item.queryParams"
              routerLinkActive="nav-link-active"
              [routerLinkActiveOptions]="item.exact ? exact : { exact: false }"
              ariaCurrentWhenActive="page"
              (click)="menuOpen.set(false)"
              class="nav-link flex h-11"
              >{{ item.label }}
              @if (item.badge) {
                <span class="badge badge-accent ml-1.5" aria-hidden="true">{{
                  item.badge > 99 ? '99+' : item.badge
                }}</span>
                <span class="sr-only">({{ item.badge }} {{ item.badgeLabel ?? unread }})</span>
              }
            </a>
          }
          <!-- Whoever is signed in has it in their own menu. -->
          @if (offersHomeScreen()) {
            <button
              type="button"
              class="nav-link flex h-11 w-full"
              (click)="escape(); homeScreen.add()"
              data-testid="menu-home-screen"
            >
              {{ homeScreenLabel }}
            </button>
          }
        </nav>
      }
    </header>

    <main
      #main
      id="main-content"
      tabindex="-1"
      class="flex flex-1 flex-col"
      [class.min-h-0]="full()"
      [attr.inert]="menuOpen() ? '' : null"
    >
      @if (!full() && !quiet()) {
        <app-home-screen-suggestion />
      }
      <ng-content select="[pageNotice]" />
      <router-outlet [routerOutletData]="{ menuOpen: menuOpen() || userMenuOpen() }" />
    </main>

    <ng-content />

    @if (!full()) {
      <footer class="app-footer max-w-none" [attr.inert]="quiet() ? '' : null">
        <span>{{ app.name }} · {{ 'v' + app.version }}</span>
        <app-instance-footer />
      </footer>
    }
  `,
})
export class AppShell {
  protected readonly auth = inject(AuthService);
  protected readonly workspaces = inject(Workspaces);
  protected readonly homeScreen = inject(HomeScreen);
  private readonly config = inject(PLATFORM_CONFIG);
  private readonly router = inject(Router);
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  private readonly menuButton = viewChild<ElementRef<HTMLElement>>('menuButton');

  /** The pages this person may open, in the app's own order. The instance may hide or reorder them. */
  readonly nav = input.required<readonly NavItem[]>();
  /** Where the product's name leads. Default: the current workspace. */
  readonly homeLink = input<string | readonly string[]>();
  readonly userMenu = input<readonly UserMenuItem[]>([]);
  /** Leaves only the page to the keyboard and to screen readers, for a page that covers the window. */
  readonly quiet = input(false);
  /** False for a site that also works without an account and has no sign-in here. */
  readonly offerSignIn = input(true);

  protected readonly app = this.config.app;
  protected readonly homeLabel = $localize`${this.app.name}:app: home`;
  protected readonly unread = $localize`new`;
  protected readonly homeScreenLabel = homeScreenLabel();
  protected readonly exact = EXACT;
  protected readonly menuOpen = signal(false);
  protected readonly userMenuOpen = signal(false);
  protected readonly signingIn = signal(false);
  private readonly layout = pageLayout();
  protected readonly full = computed(() => this.layout() === 'full');

  protected readonly home = computed(() => {
    const link = this.homeLink();
    if (link) return link;
    const slug = this.workspaces.current()?.slug;
    return slug ? ['/w', slug] : '/';
  });

  protected readonly items = computed(() => shownPages(this.config, this.nav()));
  protected readonly offersHomeScreen = computed(
    () => !this.auth.isAuthenticated() && this.homeScreen.possible()
  );
  /** Whether the menu of a narrow window has anything in it. */
  protected readonly hasMenu = computed(() => this.items().length > 0 || this.offersHomeScreen());

  constructor() {
    keepWorkspace();
    let path = pathOf(this.router.url);
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;
      const next = pathOf(event.urlAfterRedirects);
      if (next !== path) this.menuOpen.set(false);
      path = next;
    });
  }

  protected async signIn(): Promise<void> {
    this.signingIn.set(true);
    try {
      await this.auth.login();
    } finally {
      this.signingIn.set(false);
    }
  }

  protected escape(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.menuButton()?.nativeElement.focus();
  }

  protected closeOutside(target: EventTarget | null): void {
    if (target instanceof Node && !this.header().nativeElement.contains(target)) {
      this.menuOpen.set(false);
    }
  }

  private width = this.window?.innerWidth;

  /** A wider window shows the links in the bar. A phone's own bars change only the height. */
  protected resized(): void {
    if (this.window?.innerWidth !== this.width) this.menuOpen.set(false);
    this.width = this.window?.innerWidth;
  }
}

function pathOf(url: string): string {
  return url.split(/[?#]/, 1)[0];
}
