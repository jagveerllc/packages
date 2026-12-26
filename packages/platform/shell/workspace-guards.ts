import { Injectable, inject } from '@angular/core';
import {
  type ActivatedRouteSnapshot,
  BaseRouteReuseStrategy,
  type CanActivateFn,
  Router,
} from '@angular/router';
import { signInRedirect } from '@jagveerllc/platform/auth';
import { ToastService } from '@jagveerllc/platform/ui';
import { Workspaces } from './workspaces';

/**
 * For the page at `Workspaces.home`: opens the page in `returnUrl`, else the last workspace used, else the personal one. It
 * lets `WorkspaceHomePage` show when there is nowhere to go, such as while a new account is being set up.
 */
export const workspaceHomeGuard: CanActivateFn = async (route, state) => {
  const signIn = signInRedirect(state.url);
  const workspaces = inject(Workspaces);
  const router = inject(Router);
  const redirect = await signIn;
  if (redirect) return redirect;
  await workspaces.ensureLoaded();
  if (workspaces.status() !== 'ready') return true;
  const url = workspaces.destination(route.queryParamMap.get('returnUrl'));
  return url === null || router.parseUrl(url);
};

/**
 * For `/w/:slug`: makes it the current workspace. A former address leads to the same page at the new one. Someone who isn't
 * a member goes home, and so does everyone while there is no list. They come back when there is one.
 */
export const workspaceGuard: CanActivateFn = async (route, state) => {
  const signIn = signInRedirect(state.url);
  const workspaces = inject(Workspaces);
  const router = inject(Router);
  const toast = inject(ToastService);
  const redirect = await signIn;
  if (redirect) return redirect;
  await workspaces.ensureLoaded();
  const slug = route.paramMap.get('slug') ?? '';
  if (workspaces.status() === 'ready' && !workspaces.select(slug)) {
    // Its address may have changed, or they joined after the list was loaded.
    const address = (await workspaces.findAddress(slug)) ?? slug;
    await workspaces.reload();
    if (workspaces.status() === 'ready' && !workspaces.select(address)) {
      toast.error($localize`That workspace was not found, or you are not a member of it.`);
      return router.parseUrl(workspaces.home);
    }
    if (address !== slug)
      return router.parseUrl(state.url.replace(/^\/w\/[^/?#;]*/, `/w/${address}`));
  }
  if (workspaces.status() === 'ready') return true;
  return router.createUrlTree([workspaces.home], { queryParams: { returnUrl: state.url } });
};

/** Another workspace builds its pages anew, so that open requests, editors and filters stay behind. */
@Injectable()
export class WorkspaceReuse extends BaseRouteReuseStrategy {
  override shouldReuseRoute(
    next: ActivatedRouteSnapshot,
    current: ActivatedRouteSnapshot
  ): boolean {
    return (
      super.shouldReuseRoute(next, current) &&
      (next.routeConfig?.path !== 'w/:slug' ||
        next.paramMap.get('slug') === current.paramMap.get('slug'))
    );
  }
}
