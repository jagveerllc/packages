import { Directive, ElementRef, afterNextRender, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';

const ITEM =
  '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])';

/**
 * Keyboard access for a `role="menu"` popup: it focuses the first item when it opens, Up and Down (and Home and
 * End) move between items, and Escape or Tab close it. The opener gets the focus back on Escape. An item hidden on
 * this screen (`display: none`, such as one only phones show) is skipped. It also closes when the person clicks
 * somewhere else, in a frame too, so a menu needs no cover over the page.
 */
@Directive({
  selector: '[appMenuKeys]',
  standalone: true,
  host: {
    '(keydown)': 'onKeydown($event)',
    '(document:focusin)': 'leave($event.target)',
    '(document:click)': 'leave($event.target)',
    '(window:blur)': 'onBlur()',
    '(window:resize)': 'onResize()',
  },
})
export class MenuKeysDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly openingWidth = this.host.nativeElement.ownerDocument.defaultView?.innerWidth;
  /** The button that opened the menu, focused again when it closes with Escape. */
  readonly appMenuKeys = input<HTMLElement | null>(null);
  readonly closeMenu = output<void>();

  constructor() {
    // A debounced filter may update the query while the person is choosing another workspace.
    const router = inject(Router);
    const path = router.url.split(/[?#]/, 1)[0];
    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd && event.urlAfterRedirects.split(/[?#]/, 1)[0] !== path) {
        this.closeMenu.emit();
      }
    });
    afterNextRender(() => {
      const items = this.items();
      items.forEach((item) => (item.tabIndex = -1));
      items[0]?.focus();
    });
  }

  /** Another popup moves focus to its first item. Leave the opener to handle its own toggle. */
  leave(target: EventTarget | null): void {
    if (
      target instanceof Node &&
      !this.host.nativeElement.contains(target) &&
      !this.appMenuKeys()?.contains(target)
    ) {
      this.closeMenu.emit();
    }
  }

  /** A click in a frame reaches this page only as the loss of its focus. */
  onBlur(): void {
    const page = this.host.nativeElement.ownerDocument;
    setTimeout(() => {
      if (this.host.nativeElement.isConnected && page.activeElement?.tagName === 'IFRAME') {
        this.closeMenu.emit();
      }
    });
  }

  /** Rotation can move or hide the opener. Ignore browser bars changing the viewport height. */
  onResize(): void {
    if (this.host.nativeElement.ownerDocument.defaultView?.innerWidth !== this.openingWidth) {
      this.closeMenu.emit();
    }
  }

  private items(): HTMLElement[] {
    const view = this.host.nativeElement.ownerDocument.defaultView;
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>(ITEM)).filter(
      (item) =>
        !item.closest('[hidden], [inert]') && view?.getComputedStyle(item).display !== 'none'
    );
  }

  onKeydown(event: KeyboardEvent): void {
    const items = this.items();
    const index = items.indexOf(event.target as HTMLElement);
    const focus = (i: number) => {
      if (!items.length) return;
      event.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        return focus(index + 1);
      case 'ArrowUp':
        return focus(index - 1);
      case 'Home':
        return focus(0);
      case 'End':
        return focus(items.length - 1);
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.closeMenu.emit();
        this.appMenuKeys()?.focus();
        return;
      case 'Tab':
        // Let the browser continue tabbing from the button, not a detached popup.
        this.appMenuKeys()?.focus();
        this.closeMenu.emit();
        return;
      default:
        if (
          event.key.length === 1 &&
          /\S/.test(event.key) &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const typed = event.key.toLocaleLowerCase();
          for (let step = 1; step <= items.length; step++) {
            const candidate = (index + step) % items.length;
            if (items[candidate].textContent?.trim().toLocaleLowerCase().startsWith(typed)) {
              focus(candidate);
              break;
            }
          }
        }
    }
  }
}
