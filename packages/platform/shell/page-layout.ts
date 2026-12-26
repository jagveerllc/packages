import { type Signal, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';

/** `full`: the page fills the window below the app bar and scrolls inside itself, without the footer. */
export type PageLayout = 'page' | 'full';

/** The layout the open page asks for: `data: { layout: 'full' }` on its route. */
export function pageLayout(): Signal<PageLayout> {
  const router = inject(Router);
  const read = (): PageLayout => {
    let layout: PageLayout = 'page';
    for (let route = router.routerState.snapshot.root.firstChild; route; route = route.firstChild) {
      layout = (route.data['layout'] as PageLayout | undefined) ?? layout;
    }
    return layout;
  };
  return toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(read)
    ),
    { initialValue: read() }
  );
}
