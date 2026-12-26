import { Injectable, signal } from '@angular/core';

/**
 * Toast notification interface.
 */
export interface Toast {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
  duration: number;
  /**
   * Actions shown after the message, in order: for example "View usage" and
   * "Upgrade" in the account center.
   */
  links?: ToastLink[];
  /** A button that takes back what was just done. It closes the toast. */
  undo?: () => void;
}

export interface ToastLink {
  label: string;
  href: string;
}

/**
 * Toast service for displaying user notifications.
 * Uses signals for reactive state management.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly _toasts = signal<Toast[]>([]);
  readonly toasts = this._toasts.asReadonly();

  private idCounter = 0;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Allow as much time as needed to read a notification or follow an action. */
  pause(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  resume(toast: Toast): void {
    this.pause(toast.id);
    if (toast.duration > 0 && this._toasts().includes(toast)) {
      this.timers.set(
        toast.id,
        setTimeout(() => this.remove(toast.id), toast.duration)
      );
    }
  }

  /**
   * Display a success toast.
   */
  success(message: string, duration = 3000): void {
    this.add('success', message, duration);
  }

  /**
   * Display an error toast.
   */
  error(message: string, duration = 5000): void {
    this.add('error', message, duration);
  }

  /**
   * Display a warning toast, optionally with links (shown longer, so they can be followed).
   */
  warning(message: string, duration = 4000, links: ToastLink[] = []): void {
    this.add('warning', message, links.length > 0 ? Math.max(duration, 8000) : duration, {
      ...(links.length > 0 ? { links } : {}),
    });
  }

  /**
   * Display an info toast.
   */
  info(message: string, duration = 3000): void {
    this.add('info', message, duration);
  }

  /**
   * Says what was done, with a button that takes it back: `toast.undo('Post deleted.', () => this.restore(post))`.
   * Use it instead of asking first, wherever the action can be reversed.
   */
  undo(message: string, undo: () => void, duration = 10_000): void {
    this.add('success', message, duration, { undo });
  }

  /**
   * Remove a toast by ID.
   */
  remove(id: string): void {
    this.pause(id);
    this._toasts.update((toasts) => toasts.filter((t) => t.id !== id));
  }

  /**
   * Clear all toasts.
   */
  clear(): void {
    for (const id of this.timers.keys()) this.pause(id);
    this._toasts.set([]);
  }

  private add(
    type: Toast['type'],
    message: string,
    duration: number,
    more: Pick<Toast, 'links' | 'undo'> = {}
  ): void {
    const id = `toast-${++this.idCounter}-${Date.now()}`;
    const toast: Toast = { id, type, message, duration, ...more };

    this._toasts.update((toasts) => [...toasts, toast]);

    this.resume(toast);
  }
}
