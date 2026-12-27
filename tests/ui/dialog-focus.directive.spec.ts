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

  it('lets Tab go on from every control that the browser stops at', async () => {
    TestBed.overrideTemplate(
      Host,
      `<div appDialogFocus>
        <input />
        <details><summary>Logs</summary></details>
        <div contenteditable="true">Note</div>
        <audio controls></audio>
        <button>Send</button>
      </div>`
    );
    const fixture = TestBed.createComponent(Host);
    const root = fixture.nativeElement as HTMLElement;
    document.body.append(root);
    await fixture.whenStable();
    const stops = [
      ...root.querySelectorAll<HTMLElement>('input, summary, [contenteditable], audio, button'),
    ];
    // jsdom does not lay out elements, and doesn't focus all of these by itself.
    for (const stop of stops) Object.defineProperty(stop, 'offsetParent', { value: root });
    for (const stop of stops.slice(1, -1)) {
      stop.tabIndex = -1;
      stop.focus();
      expect(document.activeElement).toBe(stop);
      const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      stop.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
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
