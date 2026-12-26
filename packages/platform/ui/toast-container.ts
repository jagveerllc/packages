import { Component, ViewEncapsulation, computed, inject } from '@angular/core';
import { ToastService, Toast } from './toast.service';

/**
 * The stack of toasts, at the bottom of the window. While a dialog is open it moves to the top, away from the dialog's
 * buttons. Shells with a fixed dock set --toast-bottom-offset to its height, excluding the safe area.
 */
@Component({
  selector: 'app-toast-container',
  standalone: true,
  // Global on purpose: the second rule looks at the whole page, and both must win over the utilities below.
  encapsulation: ViewEncapsulation.None,
  styles: `
    .toast-stack {
      --clearance: calc(var(--toast-bottom-offset, 0px) + env(safe-area-inset-bottom, 0px));
      margin-bottom: var(--clearance);
      max-height: calc(100dvh - var(--clearance) - 3rem);
    }
    body:has([aria-modal='true']) .toast-stack {
      --clearance: 0px;
      top: calc(1rem + env(safe-area-inset-top, 0px));
      bottom: auto;
    }
  `,
  template: `
    <div
      class="toast-stack pointer-events-none fixed inset-x-4 bottom-4 z-[110] flex flex-col items-end gap-2 overflow-y-auto sm:inset-x-auto sm:right-6 sm:bottom-6 sm:max-w-sm"
    >
      @for (region of regions; track region.role) {
        <div
          [attr.role]="region.role"
          aria-atomic="false"
          class="flex max-w-full shrink-0 flex-col items-end gap-2 wrap-anywhere"
        >
          @for (toast of region.toasts(); track toast.id) {
            <div
              #item
              class="toast"
              (mouseenter)="toastService.pause(toast.id)"
              (mouseleave)="leave(item, toast)"
              (focusin)="toastService.pause(toast.id)"
              (focusout)="leave(item, toast, $event)"
            >
              <svg
                [class]="iconClass(toast)"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                @switch (toast.type) {
                  @case ('success') {
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M4.5 12.75l6 6 9-13.5"
                    />
                  }
                  @case ('error') {
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                    />
                  }
                  @case ('warning') {
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                    />
                  }
                  @default {
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z"
                    />
                  }
                }
              </svg>
              <div class="min-w-0 flex-1">
                <p>{{ toast.message }}</p>
                @if (toast.links?.length) {
                  <p class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                    @for (link of toast.links ?? []; track $index) {
                      <a
                        [href]="link.href"
                        [attr.aria-label]="newTab(link.label)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="link text-[13px]"
                        data-testid="toast-link"
                        >{{ link.label }}</a
                      >
                    }
                  </p>
                }
              </div>
              @if (toast.undo; as undo) {
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  (click)="toastService.remove(toast.id); undo()"
                  data-testid="toast-undo"
                  i18n
                >
                  Undo
                </button>
              }
              <button
                type="button"
                class="-m-1 grid size-7 shrink-0 place-items-center rounded-md p-1 text-fg-3 transition-colors hover:text-fg"
                (click)="toastService.remove(toast.id)"
                aria-label="Dismiss"
                i18n-aria-label
              >
                <svg class="size-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path
                    d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"
                  />
                </svg>
              </button>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class ToastContainerComponent {
  readonly toastService = inject(ToastService);

  readonly regions = [
    {
      role: 'status',
      toasts: computed(() => this.toastService.toasts().filter((toast) => toast.type !== 'error')),
    },
    {
      role: 'alert',
      toasts: computed(() => this.toastService.toasts().filter((toast) => toast.type === 'error')),
    },
  ];

  protected newTab(link: string): string {
    return $localize`${link}:link: (opens in a new tab)`;
  }

  leave(item: HTMLElement, toast: Toast, event?: FocusEvent): void {
    const next = event ? event.relatedTarget : item.ownerDocument.activeElement;
    if (next instanceof Node && item.contains(next)) return;
    if (event && item.matches(':hover')) return;
    this.toastService.resume(toast);
  }

  iconClass(toast: Toast): string {
    switch (toast.type) {
      case 'success':
        return 'text-success-fg';
      case 'error':
        return 'text-danger-fg';
      case 'warning':
        return 'text-warning-fg';
      default:
        return 'text-info-fg';
    }
  }
}
