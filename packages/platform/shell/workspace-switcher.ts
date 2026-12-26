import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { MenuKeysDirective, initial } from '@jagveerllc/platform/ui';
import type { SettingsPart } from './settings-links';
import { type Workspace, Workspaces, roleName } from './workspaces';

let nextMenuId = 0;

/** The current workspace in the app bar. Its menu has the others, and "Create team" in the account center. */
@Component({
  selector: 'app-workspace-switcher',
  imports: [MenuKeysDirective],
  template: `
    @if (visible && workspaces.current(); as current) {
      <div class="relative min-w-0">
        <button
          type="button"
          #opener
          (keydown.arrowdown)="open.set(true); $event.preventDefault()"
          (click)="open.set(!open())"
          [attr.aria-controls]="open() ? menuId : null"
          class="flex w-full max-w-[11rem] min-w-0 items-center gap-2 sm:max-w-[14rem] rounded-lg py-1 pr-2 pl-1 transition-colors hover:bg-surface-2"
          [attr.aria-expanded]="open()"
          aria-haspopup="menu"
          data-testid="workspace-switcher"
        >
          <span
            class="grid size-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold"
            aria-hidden="true"
            [class]="badgeClass(current)"
            >{{ initial(current) }}</span
          >
          <span class="min-w-0 text-left leading-tight">
            <span
              class="block truncate text-sm font-medium text-fg"
              data-testid="current-workspace"
              >{{ current.name }}</span
            >
            @if (needsSlug(current)) {
              <span class="block truncate text-[11px] text-fg-3" [title]="current.slug">{{
                current.slug
              }}</span>
            } @else {
              <span class="hidden truncate text-[11px] text-fg-3 sm:block">{{
                label(current)
              }}</span>
            }
          </span>
          <svg
            class="size-3.5 shrink-0 text-fg-3"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fill-rule="evenodd"
              d="M10.53 3.47a.75.75 0 00-1.06 0L6.22 6.72a.75.75 0 001.06 1.06L10 5.06l2.72 2.72a.75.75 0 101.06-1.06l-3.25-3.25zm-4.31 9.81l3.25 3.25a.75.75 0 001.06 0l3.25-3.25a.75.75 0 10-1.06-1.06L10 14.94l-2.72-2.72a.75.75 0 00-1.06 1.06z"
              clip-rule="evenodd"
            />
          </svg>
        </button>

        @if (open()) {
          <div
            class="menu left-0 mt-2 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto max-sm:fixed! max-sm:top-14 max-sm:left-4"
            role="menu"
            aria-label="Workspaces"
            i18n-aria-label
            [id]="menuId"
            [appMenuKeys]="opener"
            (closeMenu)="open.set(false)"
          >
            <p class="menu-label" i18n>Workspaces</p>
            @for (workspace of workspaces.workspaces(); track workspace.id) {
              <button
                type="button"
                role="menuitem"
                [attr.aria-current]="workspace.slug === current.slug ? 'true' : null"
                (click)="switchTo(workspace)"
                class="menu-item"
                [attr.data-testid]="'switch-' + workspace.slug"
              >
                <span
                  class="grid size-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold"
                  aria-hidden="true"
                  [class]="badgeClass(workspace)"
                  >{{ initial(workspace) }}</span
                >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-fg">{{ workspace.name }}</span>
                  <span class="block text-[11px] wrap-anywhere text-fg-3">
                    {{ label(workspace) }}
                    @if (needsSlug(workspace)) {
                      · {{ workspace.slug }}
                    }
                  </span>
                </span>
                @if (workspace.slug === current.slug) {
                  <svg
                    class="!text-accent-fg"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    stroke-width="2"
                    role="img"
                    aria-label="Current"
                    i18n-aria-label
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M4.5 12.75l6 6 9-13.5"
                    />
                  </svg>
                }
              </button>
            }
            @if (createTeamLink(); as href) {
              <div class="menu-separator"></div>
              <a
                [href]="href"
                rel="noreferrer"
                role="menuitem"
                class="menu-item"
                data-testid="create-team"
              >
                <svg
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1.6"
                  aria-hidden="true"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
                <ng-container i18n>Create team</ng-container>
              </a>
            }
          </div>
        }
      </div>
    }
  `,
})
export class WorkspaceSwitcher {
  private readonly router = inject(Router);
  private readonly customization = inject(PLATFORM_CONFIG).customization;
  protected readonly workspaces = inject(Workspaces);
  protected readonly visible = this.customization.navigation.showWorkspaceSwitcher;
  protected readonly menuId = `workspace-options-${++nextMenuId}`;
  protected readonly open = signal(false);

  /** Names that more than one team has. Only their addresses tell those teams apart. */
  private readonly repeatedNames = computed(() => {
    const names = this.workspaces
      .workspaces()
      .filter((w) => w.kind === 'Team')
      .map(comparable);
    return new Set(names.filter((name, index) => names.indexOf(name) !== index));
  });

  protected needsSlug(workspace: Workspace): boolean {
    return workspace.kind === 'Team' && this.repeatedNames().has(comparable(workspace));
  }

  protected initial(workspace: Workspace): string {
    return initial(workspace.name);
  }

  /** Personal workspaces take the accent, teams a neutral tint. */
  protected badgeClass(workspace: Workspace): string {
    return workspace.kind === 'Personal'
      ? 'bg-accent-soft text-accent-fg'
      : 'bg-surface-3 text-fg ring-1 ring-line';
  }

  protected label(workspace: Workspace): string {
    return workspace.kind === 'Personal'
      ? $localize`Personal`
      : `${$localize`Team`} · ${roleName(workspace.role)}`;
  }

  protected createTeamLink(): string | null {
    return this.workspaces.accountUrl('createTeam');
  }

  protected switchTo(workspace: Workspace): void {
    this.open.set(false);
    void this.router.navigate(['/w', workspace.slug, ...this.settingsPage()]);
  }

  /** The same page of the settings opens in the other workspace. What any other page shows belongs to this one. */
  private settingsPage(): string[] {
    let page = this.router.routerState.snapshot.root;
    while (page.firstChild) page = page.firstChild;
    const path = page.routeConfig?.path ?? '';
    return page.parent?.data['settings'] === ('workspace' satisfies SettingsPart) &&
      !path.includes(':')
      ? path.split('/')
      : [];
  }
}

function comparable(workspace: Workspace): string {
  return workspace.name.trim().toLowerCase();
}
