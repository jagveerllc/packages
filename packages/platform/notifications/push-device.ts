import { HttpClient } from '@angular/common/http';
import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { inlineErrors } from '@jagveerllc/platform/http';
import { firstValueFrom } from 'rxjs';

const PATH = '/api/push';
/** `push-worker.js` of this package, which the app copies to its own root. */
const WORKER = '/push-worker.js';

/**
 * - `none`: this instance doesn't have it, or the browser can't.
 * - `install`: an iPhone or iPad, where only an app on the home screen can be notified.
 * - `blocked`: the person doesn't let this site notify them.
 * - `off` and `on`: what they chose on this device.
 */
export type PushState = 'none' | 'install' | 'blocked' | 'off' | 'on';

/**
 * Whether the person is told on this device what happens, also while the app is closed. The browser has one address for the
 * app, whoever is signed in, so it belongs to the person who turned it on here and goes when they sign out.
 */
@Injectable({ providedIn: 'root' })
export class PushDevice {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly window = inject(DOCUMENT).defaultView as (Window & typeof globalThis) | null;
  private readonly customization = inject(PLATFORM_CONFIG).customization;
  /** Who turned it on here. */
  private readonly key = `${this.customization.instance.id}.push`;
  private readonly current = signal<PushState>('none');

  readonly state = this.current.asReadonly();

  constructor() {
    const router = inject(Router);
    if (this.possible() === 'none') return;
    this.auth.beforeSignOut(() => this.turnOff());
    // Someone opened a notification while the app was open.
    this.window!.navigator.serviceWorker?.addEventListener('message', ({ data, ports }) => {
      if (typeof data?.open !== 'string') return;
      ports[0]?.postMessage(true);
      void router.navigateByUrl(data.open);
    });
  }

  /**
   * For whoever is signed in now. It tells the server again where to write to, because browsers change their address, and
   * asks for a new one after the app's secret changed.
   */
  async renew(): Promise<void> {
    const person = this.auth.userId();
    const owner = this.owner();
    const possible = person ? this.possible() : 'none';
    const on =
      possible === 'off' && owner === person && this.window!.Notification.permission === 'granted';
    this.current.set(on ? 'on' : possible);
    if (!person || !owner) return;
    try {
      if (on) await this.subscribe(person);
      else await this.unsubscribe();
    } catch {
      // The browser or the server is away. The next start of the app tries it again.
    }
  }

  /** Asks the person first. Call it from a click, and show what it throws. */
  async turnOn(): Promise<void> {
    const allowed = await this.window!.Notification.requestPermission();
    this.current.set(allowed === 'denied' ? 'blocked' : 'off');
    const person = this.auth.userId();
    if (allowed !== 'granted' || !person) return;
    await this.subscribe(person);
    this.current.set('on');
  }

  async turnOff(): Promise<void> {
    if (!this.owner()) return;
    const endpoint = await this.unsubscribe();
    if (this.current() === 'on') this.current.set('off');
    // The browser takes nothing any more, and the server notices that itself when this fails.
    if (endpoint)
      await firstValueFrom(this.http.delete(PATH, { body: { endpoint }, ...inlineErrors() })).catch(
        () => undefined
      );
  }

  private async subscribe(person: string): Promise<void> {
    const { serviceWorker } = this.window!.navigator;
    const { key } = await firstValueFrom(this.http.get<{ key: string }>(PATH, inlineErrors()));
    await serviceWorker.register(WORKER);
    const { pushManager } = await serviceWorker.ready;
    let subscription = await pushManager.getSubscription();
    if (subscription && text(subscription.options.applicationServerKey) !== key) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    await firstValueFrom(this.http.put(PATH, subscription.toJSON(), inlineErrors()));
    this.storage((storage) => storage.setItem(this.key, person));
  }

  /** In the browser. Returns the address that was there. */
  private async unsubscribe(): Promise<string | undefined> {
    const worker = await this.window!.navigator.serviceWorker.getRegistration('/');
    const subscription = await worker?.pushManager.getSubscription();
    await subscription?.unsubscribe();
    this.storage((storage) => storage.removeItem(this.key));
    return subscription?.endpoint;
  }

  /** What is in the way here. `off` when nothing is. */
  private possible(): PushState {
    const view = this.window;
    if (!view || this.customization.features['push'] !== true) return 'none';
    if (!('PushManager' in view && 'Notification' in view && 'serviceWorker' in view.navigator))
      return 'standalone' in view.navigator ? 'install' : 'none';
    return view.Notification.permission === 'denied' ? 'blocked' : 'off';
  }

  private owner(): string | null {
    return this.storage((storage) => storage.getItem(this.key));
  }

  /** Storage can be refused. Then the browser has nothing of the person's either. */
  private storage<T>(use: (storage: Storage) => T): T | null {
    try {
      return this.window ? use(this.window.localStorage) : null;
    } catch {
      return null;
    }
  }
}

/** As the server writes a key: base64url. */
function text(key: ArrayBuffer | null): string {
  return btoa(String.fromCharCode(...new Uint8Array(key ?? new ArrayBuffer(0))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
