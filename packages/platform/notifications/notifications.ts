import { HttpClient } from '@angular/common/http';
import { DOCUMENT, DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { inlineErrors } from '@jagveerllc/platform/http';
import { filter, firstValueFrom } from 'rxjs';
import { PushDevice } from './push-device';

const PATH = '/api/notifications';
const REFRESH_MS = 60_000;

/**
 * How much is new since the person last opened their notifications. The frame calls {@link watch} once, and gives
 * {@link count} to the page's entry in the bar: `{ label: 'Notifications', badge: this.notifications.count() }`.
 */
@Injectable({ providedIn: 'root' })
export class Notifications {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly push = inject(PushDevice);
  private readonly counted = signal(0);
  private revision = 0;

  readonly count = this.counted.asReadonly();

  /**
   * Keeps the count current for as long as the component that calls this lives: with every page the person opens, when
   * they come back to the tab, and every minute while they look at it. Call it in a constructor.
   */
  watch(): void {
    const destroyRef = inject(DestroyRef);
    const whenSeen = () => {
      if (this.document.visibilityState === 'visible') void this.refresh();
    };
    effect(() => {
      this.auth.userId();
      untracked(() => {
        void this.refresh();
        void this.push.renew();
      });
    });
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(destroyRef)
      )
      .subscribe(() => void this.refresh());
    const timer = setInterval(whenSeen, REFRESH_MS);
    this.document.addEventListener('visibilitychange', whenSeen);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.document.removeEventListener('visibilitychange', whenSeen);
    });
  }

  /** Never fails: the number is a hint, and the old one stays when there is no answer. */
  async refresh(): Promise<void> {
    const revision = ++this.revision;
    if (!this.auth.isAuthenticated()) {
      this.counted.set(0);
      return;
    }
    try {
      const { count } = await firstValueFrom(
        this.http.get<{ count: number }>(`${PATH}/count`, inlineErrors())
      );
      if (revision === this.revision) this.counted.set(count);
    } catch {
      // The next one may work.
    }
  }

  /** The person has the list in front of them: nothing in it is new any more. */
  async seen(): Promise<void> {
    this.revision++;
    this.counted.set(0);
    try {
      await firstValueFrom(this.http.post(`${PATH}/seen`, null, inlineErrors()));
    } catch {
      // The number comes back with the next count.
    }
  }
}
