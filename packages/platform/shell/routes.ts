import type { Routes } from '@angular/router';

/** Whether these routes have the path, also inside a route that only wraps pages in a layout. */
export const reaches = (routes: Routes, path: string): boolean =>
  routes.some(
    (route) => route.path === path || (!route.path && reaches(route.children ?? [], path))
  );
