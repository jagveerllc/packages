import {
  EnvironmentInjector,
  Injectable,
  computed,
  inject,
  runInInjectionContext,
} from '@angular/core';
import { type Route, Router, type Routes } from '@angular/router';
import { AuthService, authGuard } from '@jagveerllc/platform/auth';
import { FeatureUnavailable } from './instance-routes';
import { Workspaces } from './workspaces';

export const SETTINGS_PATH = 'settings';

/** A page of the settings, for its navigation and for the command palette. */
export interface SettingsLink {
  label: string;
  link: string | readonly string[];
  /** Whether another page has an address below this one, so that only its own address is this page. */
  exact: boolean;
  /** What the command palette finds it by besides its label: the words of its address, which are English, and its own. */
  keywords: string;
  /** The heading it is under, when that isn't the person's or the workspace's. */
  group?: string;
}

/** Which part of the settings a route holds. `settingsPages()` and `workspaceSettingsPages()` write it into its data. */
export type SettingsPart = 'person' | 'workspace';

/**
 * The general page first, how other programs and people get their data out last, and what only this app has between them.
 * `data: { place: 'first' }` or `'last'` puts a page elsewhere.
 */
const ORDER = [
  SETTINGS_PATH,
  'settings/notifications',
  '',
  'settings/api-keys',
  'connect',
  'settings/export',
];
const place = ({ path = '', data }: Route) => {
  if (data?.['place']) return data['place'] === 'first' ? -1 : ORDER.length;
  const index = ORDER.indexOf(path);
  return index < 0 ? ORDER.indexOf('') : index;
};

/**
 * The pages of the settings that this person can open, read from the routes. A page that needs a role isn't there for
 * others, one for Teams isn't there in a Personal workspace, one that needs somebody signed in isn't there for visitors,
 * and neither is what the instance has turned off or what the route's own `data.shown` leaves out.
 */
@Injectable({ providedIn: 'root' })
export class SettingsLinks {
  private readonly auth = inject(AuthService);
  private readonly workspaces = inject(Workspaces);
  private readonly routes = inject(Router).config;
  private readonly injector = inject(EnvironmentInjector);

  readonly person = computed(() => this.links('person', []));
  /** Of the current workspace. */
  readonly workspace = computed(() => {
    const slug = this.workspaces.current()?.slug;
    return slug ? this.links('workspace', ['w', slug]) : [];
  });

  private links(part: SettingsPart, below: readonly string[]): readonly SettingsLink[] {
    const pages = pagesOf(this.routes, part).filter((page) => this.opens(page));
    return pages
      .sort((a, b) => place(a) - place(b))
      .map(({ path, title, data }) => ({
        label: data?.['label'] ?? title,
        link: ['/', ...below, ...path!.split('/')],
        exact: pages.some((page) => page.path!.startsWith(path + '/')),
        keywords: `${path!.replace(/[/-]/g, ' ')} ${data?.['keywords'] ?? ''}`,
        group: data?.['group'],
      }));
  }

  private opens({ path, title, data, canActivate, children }: Route): boolean {
    if (!path || path.includes(':') || typeof title !== 'string' || data?.['label'] === null)
      return false;
    if (children?.some((child) => child.component === FeatureUnavailable)) return false;
    if (canActivate?.includes(authGuard) && !this.auth.isAuthenticated()) return false;
    if (data?.['kind'] && data['kind'] !== this.workspaces.current()?.kind) return false;
    if (data?.['shown'] && !runInInjectionContext(this.injector, data['shown'])) return false;
    return !data?.['needs'] || this.workspaces.hasRole(data['needs']);
  }
}

function pagesOf(routes: Routes, part: SettingsPart): Routes {
  for (const { data, children = [] } of routes) {
    if (data?.['settings'] === part) return children;
    const found = pagesOf(children, part);
    if (found.length) return found;
  }
  return [];
}
