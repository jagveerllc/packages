import type { Route, Routes } from '@angular/router';

/** Whether these routes have the path, also inside a route that only wraps pages in a layout. */
export const reaches = (routes: Routes, path: string): boolean =>
  routes.some(
    (route) => route.path === path || (!route.path && reaches(route.children ?? [], path))
  );

/** The route that `settingsPages()` or `workspaceSettingsPages()` made. */
export function settingsFrame(routes: Routes, part: 'person' | 'workspace'): Route | undefined {
  for (const route of routes) {
    const found =
      route.data?.['settings'] === part ? route : settingsFrame(route.children ?? [], part);
    if (found) return found;
  }
  return undefined;
}
