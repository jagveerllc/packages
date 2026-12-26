import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Dialog } from '@jagveerllc/platform/ui';

@Component({
  imports: [Dialog],
  template: `
    <button id="opener" (click)="open.set(true)">Open</button>
    @if (open()) {
      <app-dialog
        heading="New project"
        [detail]="detail()"
        panelClass="max-w-2xl"
        testId="new-project"
        [busy]="busy()"
        [closable]="closable()"
        (closed)="open.set(false)"
      >
        <div class="dialog-body"><input id="name" /></div>
      </app-dialog>
    }
  `,
})
class Host {
  readonly open = signal(false);
  readonly busy = signal(false);
  readonly closable = signal(true);
  readonly detail = signal<string | null>('In Engines');
}

function open() {
  const fixture = TestBed.createComponent(Host);
  const root = fixture.nativeElement as HTMLElement;
  document.body.append(root);
  fixture.detectChanges();
  const opener = root.querySelector<HTMLElement>('#opener')!;
  opener.focus();
  opener.click();
  fixture.detectChanges();
  const find = (selector: string) => root.querySelector<HTMLElement>(selector)!;
  return { fixture, host: fixture.componentInstance, opener, find };
}

const press = (element: Element, type: string) =>
  element.dispatchEvent(new MouseEvent(type, { bubbles: true }));
const escape = () =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));

describe('Dialog', () => {
  it('is named by its heading and takes the focus until it closes', () => {
    const { fixture, host, opener, find } = open();
    const panel = find('[role=dialog]');
    expect(panel.dataset['testid']).toBe('new-project');
    expect(panel.classList).toContain('max-w-2xl');
    const text = (name: string) =>
      document.getElementById(panel.getAttribute(name)!)?.textContent?.trim();
    expect(text('aria-labelledby')).toBe('New project');
    expect(text('aria-describedby')).toBe('In Engines');
    expect(document.activeElement).toBe(find('#name'));
    find('[data-testid=close-dialog]').click();
    fixture.detectChanges();
    expect(host.open()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('returns to the page if its opener has disappeared', () => {
    const { fixture, opener, find } = open();
    const main = document.createElement('main');
    main.id = 'main-content';
    main.tabIndex = -1;
    opener.replaceWith(main);
    find('[data-testid=close-dialog]').click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(main);
  });

  it('closes on Escape and on a click outside', () => {
    const { host, fixture, find } = open();
    find('.dialog').click();
    expect(host.open()).toBe(true);
    find('.dialog-backdrop').click();
    expect(host.open()).toBe(false);
    fixture.detectChanges();
    host.open.set(true);
    fixture.detectChanges();
    escape();
    expect(host.open()).toBe(false);
  });

  it('stays open when a selection of text ends outside, and once a field was changed', () => {
    const { host, find } = open();
    const backdrop = find('.dialog-backdrop');
    press(find('#name'), 'mousedown');
    press(backdrop, 'click');
    expect(host.open()).toBe(true);
    find('#name').dispatchEvent(new Event('input', { bubbles: true }));
    press(backdrop, 'mousedown');
    press(backdrop, 'click');
    expect(host.open()).toBe(true);
    escape();
    expect(host.open()).toBe(false);
  });

  it("can't be closed while it is busy, or when only its own button may", () => {
    const { host, fixture, find } = open();
    host.busy.set(true);
    fixture.detectChanges();
    expect(find('[data-testid=close-dialog]')).toHaveProperty('disabled', true);
    escape();
    find('.dialog-backdrop').click();
    expect(host.open()).toBe(true);
    host.busy.set(false);
    host.closable.set(false);
    fixture.detectChanges();
    expect(find('[data-testid=close-dialog]')).toBeNull();
    escape();
    find('.dialog-backdrop').click();
    expect(host.open()).toBe(true);
  });
});
