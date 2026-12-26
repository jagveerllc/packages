import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, RouterOutlet, provideRouter } from '@angular/router';
import {
  ConfirmOutletComponent,
  type UnsavedWork,
  trackUnsavedChanges,
  unsavedChangesGuard,
} from '@jagveerllc/platform/ui';

let work: UnsavedWork;

@Component({ selector: 'app-editor', template: 'Editor' })
class Editor {
  readonly tracked = trackUnsavedChanges(work);
}

@Component({ selector: 'app-other', template: 'Other' })
class Other {}

@Component({
  imports: [RouterOutlet, ConfirmOutletComponent],
  template: `<router-outlet /><app-confirm-outlet />`,
})
class App {
  readonly router = inject(Router);
}

async function open(options: Partial<UnsavedWork> = {}) {
  const dirty = signal(true);
  work = { dirty, ...options };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'edit', component: Editor, canDeactivate: [unsavedChangesGuard] },
        { path: 'other', component: Other },
      ]),
    ],
  });
  const fixture = TestBed.createComponent(App);
  document.body.append(fixture.nativeElement as HTMLElement);
  const { router } = fixture.componentInstance;
  await router.navigateByUrl('/edit');
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const press = async (label: string) => {
    const button = await vi.waitFor(() => {
      const found = Array.from(root.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === label
      );
      expect(found).toBeTruthy();
      return found!;
    });
    button.click();
    await fixture.whenStable();
  };
  const closing = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { dirty, router, root, press, closing };
}

describe('unsaved changes', () => {
  it('asks before leaving the page, and stays or leaves', async () => {
    const { router, root, press, closing } = await open();
    expect(closing()).toBe(true);

    let leaving = router.navigateByUrl('/other');
    await press('Stay');
    expect(await leaving).toBe(false);
    expect(router.url).toBe('/edit');

    leaving = router.navigateByUrl('/other');
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Your unsaved changes will be lost.')
    );
    expect(root.textContent).not.toContain('Save and leave');
    await press('Leave');
    expect(await leaving).toBe(true);
    // The page is gone, so nothing holds the tab any more.
    expect(closing()).toBe(false);
  });

  it('asks nothing when all is saved', async () => {
    const { dirty, router, closing } = await open();
    dirty.set(false);
    expect(closing()).toBe(false);
    expect(await router.navigateByUrl('/other')).toBe(true);
  });

  it('can save first, and stays when that fails', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
    const { router, press } = await open({ save });

    let leaving = router.navigateByUrl('/other');
    await press('Save and leave');
    expect(await leaving).toBe(false);

    leaving = router.navigateByUrl('/other');
    await press('Save and leave');
    expect(await leaving).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });
});
