import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { notFoundRoute } from '@jagveerllc/platform/shell';

it('shows a page with a title and the way home for an unknown address', async () => {
  TestBed.configureTestingModule({ providers: [provideRouter([notFoundRoute()])] });
  const harness = await RouterTestingHarness.create('/no/such/page');
  const root = harness.routeNativeElement!;
  expect(root.querySelector('h1')?.textContent).toBe('Page not found');
  expect(root.querySelector('a')?.getAttribute('href')).toBe('/');
  expect(TestBed.inject(Title).getTitle()).toBe('Page not found');
});
