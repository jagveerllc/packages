import { TestBed } from '@angular/core/testing';
import { LoadErrorComponent } from '@jagveerllc/platform/ui';

it('says what failed and offers a retry that cannot be pressed twice', async () => {
  const fixture = TestBed.createComponent(LoadErrorComponent);
  const retry = vi.fn();
  fixture.componentInstance.retry.subscribe(retry);
  fixture.componentRef.setInput('message', 'Could not load the members.');
  fixture.componentRef.setInput('detail', 'The server is unavailable.');
  await fixture.whenStable();
  const alert = fixture.nativeElement.querySelector('[role="alert"]') as HTMLElement;
  const button = alert.querySelector('button')!;
  expect(alert.textContent).toContain('Could not load the members.');
  expect(alert.textContent).toContain('The server is unavailable.');
  expect(button.textContent?.trim()).toBe('Try again');
  button.click();
  fixture.componentRef.setInput('busy', true);
  await fixture.whenStable();
  button.click();
  expect(retry).toHaveBeenCalledTimes(1);
});
