import {
  DOCUMENT,
  Directive,
  ElementRef,
  OnDestroy,
  afterNextRender,
  inject,
  output,
} from '@angular/core';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), details > summary:first-of-type, ' +
  'audio[controls], video[controls], [contenteditable]:not([contenteditable="false"])';
const FIELD =
  'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

// A moving toast must never take initial focus or join the dialog's tab cycle.
function isDialogControl(el: HTMLElement): boolean {
  return !el.closest('app-toast-container, [data-jv-toast]');
}

// A second dialog can open inside, or alongside, the first one. Only the top panel
// is interactive. Remove only inert flags this stack added, including on teardown.
type DialogStack = {
  panels: HTMLElement[];
  blocked: Set<Element>;
  feedback?: { host: HTMLElement; anchor: Comment };
};
const dialogs = new WeakMap<Document, DialogStack>();

function updateStack(panel: HTMLElement, opening: boolean): boolean {
  const doc = panel.ownerDocument;
  const stack: DialogStack = dialogs.get(doc) ?? { panels: [], blocked: new Set<Element>() };
  const wasTop = stack.panels.at(-1) === panel;
  if (opening) {
    stack.panels.push(panel);
    dialogs.set(doc, stack);
  } else {
    stack.panels = stack.panels.filter((p) => p !== panel);
  }
  for (const el of stack.blocked) el.removeAttribute('inert');
  stack.blocked.clear();
  const top = stack.panels.at(-1);
  if (!top) {
    if (stack.feedback) stack.feedback.anchor.replaceWith(stack.feedback.host);
    dialogs.delete(doc);
  } else {
    // Keep announcements inside the aria-modal boundary without adding transient
    // controls to the dialog's Tab cycle. The anchor survives a detached panel.
    if (!stack.feedback) {
      const host = doc.querySelector<HTMLElement>('app-toast-container');
      if (host && !host.closest('[inert]')) {
        const anchor = doc.createComment('toast outlet');
        host.before(anchor);
        stack.feedback = { host, anchor };
      }
    }
    if (stack.feedback && stack.feedback.host.parentElement !== top) {
      top.append(stack.feedback.host);
    }
    for (let child = top; child !== doc.body && child.parentElement; child = child.parentElement) {
      for (const sibling of Array.from(child.parentElement.children)) {
        if (sibling !== child && !sibling.hasAttribute('inert')) {
          sibling.setAttribute('inert', '');
          stack.blocked.add(sibling);
        }
      }
    }
  }
  return wasTop;
}

/**
 * Put on a dialog panel (`<div class="dialog" appDialogFocus>`). When the dialog opens, focus moves into it: to
 * the element marked `autofocus`, else the first field, else the first button. Tab and Shift+Tab stay inside the
 * dialog, and when it closes focus goes back to whatever had it before (usually the button that opened it).
 *
 * `(escaped)` tells the top dialog, and no other, that Escape was pressed: `<div appDialogFocus (escaped)="close()">`.
 * Don't listen for Escape on the document as well. A menu or another control in the dialog that uses the key itself
 * stops it or prevents its default.
 */
@Directive({
  selector: '[appDialogFocus]',
  standalone: true,
  host: { '(keydown)': 'onKeydown($event)', '(document:keydown.escape)': 'onEscape($event)' },
})
export class DialogFocusDirective implements OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly previous = inject(DOCUMENT).activeElement as HTMLElement | null;
  /** Escape was pressed while this was the top dialog. */
  readonly escaped = output<void>();

  constructor() {
    afterNextRender(() => {
      const panel = this.host.nativeElement;
      updateStack(panel, true);
      const firstControl = (selector: string) =>
        Array.from(panel.querySelectorAll<HTMLElement>(selector)).find(isDialogControl);
      const target =
        firstControl('[autofocus]:not(:disabled)') ??
        firstControl(FIELD) ??
        this.focusables()[0] ??
        panel;
      if (target === panel) {
        panel.setAttribute('tabindex', '-1');
      }
      target.focus();
    });
  }

  onEscape(event: Event): void {
    // Escape also ends the composition of a character in an input method.
    if (event.defaultPrevented || (event as KeyboardEvent).isComposing || !this.isTop()) return;
    // Closing one dialog can make another the top one before its own listener runs.
    event.preventDefault();
    this.escaped.emit();
  }

  private isTop(): boolean {
    const panel = this.host.nativeElement;
    return dialogs.get(panel.ownerDocument)?.panels.at(-1) === panel;
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !this.isTop()) {
      return;
    }
    const items = this.focusables();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = this.host.nativeElement.ownerDocument.activeElement;
    if (event.shiftKey && (active === first || !items.includes(active as HTMLElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !items.includes(active as HTMLElement))) {
      event.preventDefault();
      first.focus();
    }
  }

  ngOnDestroy(): void {
    const panel = this.host.nativeElement;
    if (!updateStack(panel, false)) return;
    const doc = panel.ownerDocument;
    // A suggestion or menu item may have been removed while opening the dialog.
    if (this.previous?.isConnected && this.previous !== doc.body) this.previous.focus();
    else doc.getElementById('main-content')?.focus();
  }

  private focusables(): HTMLElement[] {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) =>
        isDialogControl(el) &&
        !el.matches(':disabled') &&
        (el.offsetParent !== null || el === el.ownerDocument.activeElement)
    );
  }
}
