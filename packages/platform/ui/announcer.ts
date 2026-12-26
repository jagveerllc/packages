import { Injectable, signal } from '@angular/core';

/**
 * Says something to screen readers without showing it: `startApp()` renders `message` in a polite, visually hidden
 * live region. For results that otherwise only appear on screen (a post that was published, more items loaded).
 * Errors keep their own `role="alert"`.
 */
@Injectable({ providedIn: 'root' })
export class Announcer {
  readonly message = signal('');
  private timer: ReturnType<typeof setTimeout> | undefined;

  announce(text: string): void {
    // Cleared first, so the same words said twice are announced twice.
    this.message.set('');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.message.set(text), 100);
  }
}
