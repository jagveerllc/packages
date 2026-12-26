import { DOCUMENT, Injectable, inject } from '@angular/core';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { AUTH_PROVIDER } from './auth-provider';

/** What someone wrote and hasn't saved yet. */
export interface DeviceDraft<T> {
  value: T;
  savedAt: Date;
}

/** How long a draft stays on the device. */
export const DRAFT_DAYS = 7;

/**
 * Keeps what the signed-in person is writing in this browser, so that a reload, a closed tab, a crash or an expired
 * session doesn't lose it. A page writes while there are unsaved changes, offers the draft when it opens again, and
 * removes it once the work is saved or discarded. Drafts end after a week and when the person signs out.
 *
 * The name says what is written: `article.42`, or `article.new.<workspace>`. Check the value that comes back: an older
 * version of the app may have written it.
 */
@Injectable({ providedIn: 'root' })
export class DeviceDrafts {
  private readonly document = inject(DOCUMENT);
  private readonly auth = inject(AUTH_PROVIDER);
  private readonly prefix = `${inject(PLATFORM_CONFIG).customization.instance.id}.draft.`;

  /** Who is signing out. Their page may still save while it closes. */
  private leaving: unknown = null;

  constructor() {
    // Whoever wrote them: nobody else comes back for them.
    for (const key of this.keys(this.prefix)) this.readKey(key);
  }

  read<T>(name: string): DeviceDraft<T> | null {
    const mine = this.mine();
    return mine ? this.readKey<T>(mine + name) : null;
  }

  write(name: string, value: unknown): void {
    const mine = this.mine();
    if (mine && this.auth.user() !== this.leaving)
      this.use((s) => s.setItem(mine + name, JSON.stringify({ savedAt: Date.now(), value })));
  }

  remove(name: string): void {
    const mine = this.mine();
    if (mine) this.use((storage) => storage.removeItem(mine + name));
  }

  /** Removes everything of the signed-in person, and keeps nothing more until they sign in again. Signing out does it. */
  clear(): void {
    const mine = this.mine();
    if (!mine) return;
    this.leaving = this.auth.user();
    for (const key of this.keys(mine)) this.use((storage) => storage.removeItem(key));
  }

  private mine(): string | null {
    const person = this.auth.user()?.sub;
    return person ? `${this.prefix}${encodeURIComponent(person)}.` : null;
  }

  private readKey<T>(key: string): DeviceDraft<T> | null {
    try {
      const raw = this.use((storage) => storage.getItem(key));
      if (!raw) return null;
      const { savedAt, value } = JSON.parse(raw) as { savedAt: number; value: T };
      if (Date.now() - savedAt < DRAFT_DAYS * 86_400_000)
        return { value, savedAt: new Date(savedAt) };
    } catch {
      // Damaged.
    }
    this.use((storage) => storage.removeItem(key));
    return null;
  }

  private keys(prefix: string): string[] {
    return (
      this.use((storage) => Object.keys(storage).filter((key) => key.startsWith(prefix))) ?? []
    );
  }

  /** Storage can be full or refused. The question before leaving with unsaved changes still protects the work. */
  private use<R>(work: (storage: Storage) => R): R | null {
    try {
      const storage = this.document.defaultView?.localStorage;
      return storage ? work(storage) : null;
    } catch {
      return null;
    }
  }
}
