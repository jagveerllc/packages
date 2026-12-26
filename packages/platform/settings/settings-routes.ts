import { inject } from '@angular/core';
import { type CanActivateFn, type Route, Router, type Routes } from '@angular/router';
import {
  SETTINGS_PATH,
  type SettingsPart,
  type WorkspaceRole,
  Workspaces,
} from '@jagveerllc/platform/shell';
import { ToastService } from '@jagveerllc/platform/ui';

/**
 * The settings of a person: `/settings`, which every app has, and the app's pages beside it. They are ordinary routes with
 * their whole path, so each keeps the address it has:
 *
 * `settingsPages([{ path: 'settings/api-keys', title: 'API keys', component: KeysPage }, { path: 'connect', … }])`
 *
 * A page with a title is in the navigation. `data: { label: '…' }` calls it something shorter there, and `label: null` leaves
 * it out, for a page that another one leads to. The command palette finds a page by its address and its
 * `keywords` too: `data: { keywords: 'mcp tokens' }`.
 */
export function settingsPages(own: Routes = []): Route {
  return frame('person', [
    {
      path: SETTINGS_PATH,
      title: $localize`Settings`,
      data: { label: $localize`General`, keywords: $localize`install app phone home screen` },
      loadComponent: () => import('./general.page').then((m) => m.GeneralSettings),
    },
    ...own,
  ]);
}

/**
 * The settings of a workspace, among the children of `w/:slug`. `data: { needs: 'Admin' }` keeps a page for those who
 * have that role, or one that may do more, and `data: { kind: 'Team' }` for Teams. The server decides again.
 */
export function workspaceSettingsPages(own: Routes = []): Route {
  return frame('workspace', [
    {
      path: SETTINGS_PATH,
      title: $localize`Workspace settings`,
      data: { label: $localize`General` },
      loadComponent: () => import('./workspace.page').then((m) => m.WorkspaceSettings),
    },
    ...own.map((page) =>
      page.data?.['needs'] || page.data?.['kind']
        ? { ...page, canActivate: [workspacePageGuard, ...(page.canActivate ?? [])] }
        : page
    ),
  ]);
}

/**
 * `/w/:slug/settings/files`, for {@link workspaceSettingsPages}: what the workspace's files take of its plan's storage and downloads,
 * from the server's `GET /api/workspaces/{slug}/files/usage`.
 *
 * `filesPage($localize`Both count the images and files in documents.`)`
 *
 * @param counts What counts, in a sentence or two.
 * @param storage The plan's limit on storage, in MiB.
 */
export function filesPage(counts: string, storage = 'storage_mb'): Route {
  return {
    path: 'settings/files',
    title: $localize`Files`,
    data: { needs: 'Member', keywords: $localize`storage downloads limit usage`, counts, storage },
    loadComponent: () => import('./files.page').then((m) => m.FilesUsagePage),
  };
}

function frame(settings: SettingsPart, children: Routes): Route {
  return {
    path: '',
    data: { settings },
    loadComponent: () => import('./settings.layout').then((m) => m.SettingsLayout),
    children,
  };
}

/** Sends others to the workspace's general page. The guard of `w/:slug` ran before it, so the role is known. */
const workspacePageGuard: CanActivateFn = ({ data }) => {
  const workspaces = inject(Workspaces);
  const workspace = workspaces.current();
  const general = inject(Router).createUrlTree(['/w', workspace?.slug, SETTINGS_PATH]);
  // Whoever goes from a Team to their Personal workspace on such a page needs no explanation.
  if (data['kind'] && data['kind'] !== workspace?.kind) return general;
  const needs = data['needs'] as WorkspaceRole | undefined;
  if (!needs || workspaces.hasRole(needs)) return true;
  inject(ToastService).error(
    needs === 'Owner'
      ? $localize`Only the workspace's Owner can open this page.`
      : needs === 'Admin'
        ? $localize`Only the workspace's Owners and Admins can open this page.`
        : $localize`Viewers of the workspace can't open this page.`
  );
  return general;
};
