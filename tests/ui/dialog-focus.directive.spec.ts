import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogFocusDirective } from '@jagveerllc/platform/ui';

@Component({
  imports: [DialogFocusDirective],
  template: `
    @if (outer()) {
      <div appDialogFocus id="outer" (escaped)="outer.set(false)"><button>Outer</button></div>
    }
    @if (inner()) {
      <div appDialogFocus id="inner" (escaped)="inner.set(false)"><input /></div>
    }
  `,
})
class Host {
  readonly outer = signal(true);
  readonly inner = signal(false);
}

const escape = (init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });

describe('DialogFocusDirective', () => {
  it('keeps initial focus and Tab on dialog controls, even after a toast click', async () => {
    TestBed.overrideTemplate(
      Host,
      '<div appDialogFocus><div data-jv-toast><input autofocus /></div><input id="field" /></div>'
    );
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await fixture.whenStable();
    const field = root.querySelector<HTMLInputElement>('#field')!;
    const toast = root.querySelector<HTMLInputElement>('[data-jv-toast] input')!;
    expect(document.activeElement).toBe(field);
    // jsdom does not lay out elements.
    Object.defineProperty(field, 'offsetParent', { value: root });
    for (const shiftKey of [true, false]) {
      toast.focus();
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      toast.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(field);
    }
  });

  it('closes one dialog per Escape, the top one first', async () => {
    const fixture = TestBed.createComponent(Host);
    const host = fixture.componentInstance;
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    host.inner.set(true);
    await fixture.whenStable();

    document.dispatchEvent(escape());
    await fixture.whenStable();
    expect([host.outer(), host.inner()]).toEqual([true, false]);

    document.dispatchEvent(escape());
    await fixture.whenStable();
    expect(host.outer()).toBe(false);
  });

  it('ignores an Escape that something in the dialog used, or an input method', async () => {
    const fixture = TestBed.createComponent(Host);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const used = escape();
    used.preventDefault();
    document.dispatchEvent(used);
    document.dispatchEvent(escape({ isComposing: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.outer()).toBe(true);
  });
});
