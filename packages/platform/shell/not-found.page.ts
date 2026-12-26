import { Component } from '@angular/core';
import { type Route, RouterLink } from '@angular/router';

@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink],
  template: `
    <div class="page page-narrow">
      <h1 class="page-title" i18n>Page not found</h1>
      <p class="page-subtitle" i18n>Check the address, or start again from the home page.</p>
      <a class="btn btn-primary mt-6" routerLink="/" i18n>Go to the home page</a>
    </div>
  `,
})
export class NotFoundPage {}

/** What an address without a page shows. The last child of the route of `<app-shell>`, so that the bar is there. */
export function notFoundRoute(): Route {
  return { path: '**', title: $localize`Page not found`, component: NotFoundPage };
}
