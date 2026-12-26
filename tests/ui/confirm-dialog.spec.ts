import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ToastService,
  ToastContainerComponent,
  ConfirmDialogComponent,
} from '@jagveerllc/platform/ui';

@Component({
  imports: [ConfirmDialogComponent, ToastContainerComponent],
  template: `
    <button type="button">Open</button>
    <section inert></section>
    <app-toast-container />
    @if (count() >= 1) {
      <app-confirm-dialog title="First" message="Proceed?" />
    }
    @if (count() >= 2) {
      <app-confirm-dialog title="Second" message="Are you sure?" [busy]="true" />
    }
  `,
})
class StackHostComponent {
  readonly count = signal(1);
}

function render(busy = false) {
  TestBed.configureTestingModule({ imports: [ConfirmDialogComponent] });
  const fixture = TestBed.createComponent(ConfirmDialogComponent);
  fixture.componentRef.setInput('title', 'Remove Bob?');
  fixture.componentRef.setInput('message', 'Bob loses access.');
  fixture.componentRef.setInput('confirmLabel', 'Remove');
  fixture.componentRef.setInput('busy', busy);
  const events: string[] = [];
  fixture.componentInstance.confirmed.subscribe(() => events.push('confirmed'));
  fixture.componentInstance.cancelled.subscribe(() => events.push('cancelled'));
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, events };
}

describe('ConfirmDialogComponent', () => {
  it('is a modal alert dialog that confirms or cancels', () => {
    const { el, events } = render();
    const dialog = el.querySelector('[role=alertdialog]');

    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(el.querySelector(`#${dialog?.getAttribute('aria-labelledby')}`)?.textContent).toContain(
      'Remove Bob?'
    );
    expect(el.querySelector(`#${dialog?.getAttribute('aria-describedby')}`)?.textContent).toContain(
      'Bob loses access.'
    );
    (el.querySelector('[data-testid=confirm]') as HTMLButtonElement).click();
    (el.querySelector('button[autofocus]') as HTMLButtonElement).click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(events).toEqual(['confirmed', 'cancelled', 'cancelled']);
  });

  it('shows why the action failed inside the dialog and brings the focus back', async () => {
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    document.body.append(fixture.nativeElement);
    fixture.componentRef.setInput('title', 'Remove Bob?');
    fixture.componentRef.setInput('message', 'Bob loses access.');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const confirm = el.querySelector<HTMLButtonElement>('[data-testid=confirm]')!;
    expect(el.querySelector('[role=alert]')).toBeNull();
    confirm.focus();
    fixture.componentRef.setInput('busy', true);
    await fixture.whenStable();
    // A browser drops the focus of a button that becomes disabled; jsdom doesn't.
    confirm.blur();
    fixture.componentRef.setInput('busy', false);
    fixture.componentRef.setInput('error', 'Bob is the last owner.');
    await fixture.whenStable();

    expect(el.querySelector('[role=alertdialog] [role=alert]')?.textContent).toContain(
      'last owner'
    );
    expect(document.activeElement).toBe(confirm);
    fixture.destroy();
  });

  it('isolates stacked panels, restoring the previous dialog and preserving existing inert content', () => {
    const fixture = TestBed.createComponent(StackHostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const background = el.querySelector('button')!;
    expect(background.hasAttribute('inert')).toBe(true);

    fixture.componentInstance.count.set(2);
    fixture.detectChanges();
    const [first, second] = Array.from(el.querySelectorAll('[role=alertdialog]'));
    for (const attr of ['aria-labelledby', 'aria-describedby']) {
      expect(first.getAttribute(attr)).not.toBe(second.getAttribute(attr));
    }
    expect(first.closest('[inert]')).not.toBeNull();
    expect(second.closest('[inert]')).toBeNull();

    fixture.componentInstance.count.set(1);
    fixture.detectChanges();
    expect(first.closest('[inert]')).toBeNull();
    expect(background.hasAttribute('inert')).toBe(true);

    fixture.componentInstance.count.set(0);
    fixture.detectChanges();
    expect(background.hasAttribute('inert')).toBe(false);
    expect(el.querySelector('section')!.hasAttribute('inert')).toBe(true);
  });

  it('keeps one interactive feedback outlet in the top panel and restores it on close', () => {
    const fixture = TestBed.createComponent(StackHostComponent);
    const el = fixture.nativeElement as HTMLElement;
    const service = TestBed.inject(ToastService);
    const open = (count: number) => {
      fixture.componentInstance.count.set(count);
      fixture.detectChanges();
    };
    open(1);
    const host = el.querySelector('app-toast-container')!;
    const first = el.querySelector('[role=alertdialog]')!;
    open(2);
    service.error('Could not save');
    service.warning('No credit', 8000, [{ label: 'View usage', href: '/usage' }]);
    fixture.detectChanges();
    const second = el.querySelectorAll('[role=alertdialog]')[1];
    expect(el.querySelectorAll('app-toast-container')).toHaveLength(1);
    expect(second.contains(host)).toBe(true);
    expect(host.closest('[inert]')).toBeNull();
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Could not save');
    expect(first.closest('[inert]')).not.toBeNull();
    expect(second.querySelector('[data-testid=confirm]:disabled')).not.toBeNull();
    expect(document.activeElement).toBe(second);
    const link = host.querySelector('a')!;
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute('href')).toBe('/usage');
    host.querySelector<HTMLButtonElement>('[role=status] button')!.click();
    fixture.detectChanges();
    expect(service.toasts().map((t) => t.message)).toEqual(['Could not save']);

    open(1);
    expect(first.contains(host)).toBe(true);
    const dismiss = host.querySelector('button')!;
    dismiss.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    dismiss.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(first.contains(document.activeElement)).toBe(true);
    dismiss.click();
    expect(service.toasts()).toHaveLength(0);
    open(0);
    expect(host.parentElement).toBe(el);
    expect(host.closest('[inert]')).toBeNull();
  });

  it("can't be confirmed again or closed while the action runs", () => {
    const { el, events } = render(true);
    const confirm = el.querySelector('[data-testid=confirm]') as HTMLButtonElement;
    const cancel = el.querySelector('button[autofocus]') as HTMLButtonElement;

    expect(confirm.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    confirm.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (el.querySelector('.dialog-backdrop') as HTMLElement).click();
    expect(events).toEqual([]);
  });
});
