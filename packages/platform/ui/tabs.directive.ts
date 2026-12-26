import { Directive, ElementRef, booleanAttribute, inject, input } from '@angular/core';

const CHOICE = '[role="tab"], [role="radio"]';

/**
 * The arrow keys, Home and End for a tab list: they move to a tab and select it. Put it on the element around the
 * tabs, and name it: `<div appTabList aria-label="Project">`. With `role="radiogroup"` it does the same for a group
 * of `role="radio"` buttons, which set their own `aria-checked` and `tabindex`.
 */
@Directive({
  selector: '[appTabList]',
  host: { '[attr.role]': 'role', '(keydown)': 'onKeydown($event)' },
})
export class TabListDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly role = this.host.getAttribute('role') ?? 'tablist';

  onKeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    // The nearest list only: a panel inside the element can have tabs of its own.
    const items = Array.from(this.host.querySelectorAll<HTMLElement>(CHOICE)).filter(
      (item) =>
        item.closest('[role="tablist"], [role="radiogroup"]') === this.host &&
        !item.matches(':disabled, [aria-disabled="true"]')
    );
    const index = items.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    const vertical = this.host.getAttribute('aria-orientation') === 'vertical';
    const radios = this.role === 'radiogroup';
    const rtl = getComputedStyle(this.host).direction === 'rtl';
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowLeft':
        if (vertical && !radios) return;
        next = index + ((event.key === 'ArrowRight') === rtl ? -1 : 1);
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (!vertical && !radios) return;
        next = index + (event.key === 'ArrowDown' ? 1 : -1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = items[(next + items.length) % items.length];
    target.focus();
    target.click();
  }
}

/**
 * One tab: `<button [appTab]="selected()" controls="members-panel" (click)="select()">`. Only the selected tab is in
 * the Tab order. Give the panel `role="tabpanel"`, the ID named here, and `aria-labelledby` with the tab's ID.
 */
@Directive({
  selector: 'button[appTab]',
  host: {
    type: 'button',
    role: 'tab',
    '[attr.aria-selected]': 'appTab()',
    '[attr.tabindex]': 'appTab() ? 0 : -1',
    '[attr.aria-controls]': 'controls()',
  },
})
export class TabDirective {
  /** Whether this tab is the selected one. */
  readonly appTab = input.required({ transform: booleanAttribute });
  /** The panel's ID. Leave it out while the panel isn't in the page. */
  readonly controls = input<string | null>(null);
}
