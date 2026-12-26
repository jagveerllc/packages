import { Component, inject } from '@angular/core';
import { Router, RouterLink, type Routes } from '@angular/router';
import type { Customization } from '@jagveerllc/platform/config';
import { reaches } from './routes';

@Component({
  selector: 'app-feature-unavailable',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="page">
      <h1 class="page-title" i18n>This page is unavailable</h1>
      <p class="my-4" i18n>This feature is disabled on this instance.</p>
      <a class="link" routerLink="/" i18n>Go home</a>
    </div>
  `,
})
export class FeatureUnavailable {}

export interface RoutePolicy {
  /** Only redirect at a bare workspace URL in workspace-first applications. */
  workspace: boolean;
  destinations: readonly string[];
  /** Capability by route path. Entries act only on explicit false; the backend remains authoritative. */
  features: Record<string, string>;
  /** A native feature like Studio can be unavailable even when configured as the landing page. */
  unavailable?: string[];
}

/** Construct a fresh route tree for this bootstrap. No input can create a path or replace a guard. */
export function instanceRoutes(
  routes: Routes,
  settings: Customization,
  policy: RoutePolicy
): Routes {
  const { navigation, features } = settings;
  const disabled = (path: string) => {
    // The shared pages have the same switches even if an app omits them from its policy.
    if (path === 'connect' || path.startsWith('connect/')) return features['connectors'] === false;
    if (path === 'settings/api-keys' || path.startsWith('settings/api-keys/'))
      return features['apiKeys'] === false;
    const capability = policy.features[path];
    return capability && features[capability] === false;
  };
  const selected = navigation.landingPage;
  const landing =
    selected &&
    policy.destinations.includes(selected) &&
    !disabled(selected) &&
    !navigation.hidden.includes(selected) &&
    !policy.unavailable?.includes(selected)
      ? selected
      : null;
  const map = (entries: Routes): Routes =>
    entries.map((route) => {
      const path = route.path;
      if (path && disabled(path))
        return {
          path,
          pathMatch: 'prefix',
          title: $localize`Unavailable`,
          children: [{ path: '**', component: FeatureUnavailable }],
        };
      if (!route.children) return route;
      const children = map(route.children);
      // Preserve incoming deep links, including legacy query-based destinations and sign-in state.
      if (landing && path === (policy.workspace ? 'w/:slug' : '') && reaches(children, landing)) {
        children.unshift({
          path: '',
          pathMatch: 'full',
          canMatch: [
            () => {
              const url = inject(Router).currentNavigation()?.extractedUrl;
              return !url?.fragment && !Object.keys(url?.queryParams ?? {}).length;
            },
          ],
          component: FeatureUnavailable,
          canActivate: [
            (route) => {
              const slug = route.parent?.paramMap.get('slug');
              return inject(Router).createUrlTree(
                policy.workspace ? ['/w', slug, landing] : ['/', landing]
              );
            },
          ],
        });
      }
      return { ...route, children };
    });
  return map(routes);
}
