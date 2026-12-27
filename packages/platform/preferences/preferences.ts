import { HttpClient } from '@angular/common/http';
import {
  DOCUMENT,
  Injectable,
  Injector,
  type Signal,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG, chooseTheme, selectedTheme } from '@jagveerllc/platform/config';
import { errorMessage, inlineErrors } from '@jagveerllc/platform/http';
import { keepLanguage, keptLanguage, localeChoice, showsLanguage } from '@jagveerllc/platform/i18n';
import { UnsavedChanges } from '@jagveerllc/platform/ui';
import { firstValueFrom } from 'rxjs';
import { LANGUAGE, type Preference, THEME } from './preference';

const PATH = '/api/settings';

type Values = Readonly<Record<string, unknown>>;

/** What this browser has, so that a page looks right before the server has answered, and for visitors. */
interface Copy {
  /** Whose it is. Null: a visitor's. */
  readonly person: string | null;
  readonly values: Values;
}

/** `device`: nobody is signed in, and only this browser keeps them. */
export type PreferencesStatus = 'device' | 'loading' | 'ready' | 'error';

/**
 * What the person has decided for themselves in this app, and in all of them: the theme, the language, single keys. The
 * server keeps it (`MapSettings()`), and `startApp()` loads it for whoever signs in.
 *
 * `readonly hidden = this.preferences.value(HIDDEN_KINDS);` and `this.preferences.set(HIDDEN_KINDS, ['poem'])`.
 *
 * A visitor's choices stay in the browser. They become the person's when they sign in, where the person has made none.
 */
@Injectable({ providedIn: 'root' })
export class Preferences {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly unsaved = inject(UnsavedChanges);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView;
  private readonly config = inject(PLATFORM_CONFIG).customization;
  private readonly key = `${this.config.instance.id}.preferences`;

  private readonly copy = signal(this.read());
  /** The theme and the language have a place of their own in the browser: they are needed before the app starts. */
  private readonly shown = signal<Values>({
    theme: selectedTheme(this.config, this.document),
    language: (this.window && keptLanguage(this.config, this.window)) ?? '',
  });
  private readonly state = signal<PreferencesStatus>('device');
  private readonly reason = signal('');
  /** What the server has, as far as this page knows. */
  private kept: Values = {};
  /** How many answers are still to come for a key. */
  private readonly saving = new Map<string, number>();
  /** Everything that is sent to the server, one after the other. */
  private queue: Promise<unknown> = Promise.resolve();

  readonly status = this.state.asReadonly();
  /** Why they could not be loaded, when `status` is `error`. */
  readonly error = this.reason.asReadonly();

  /** Follows who is signed in. `startApp()` calls it. */
  start(): void {
    // What was changed just before must still be saved in their name.
    this.auth.beforeSignOut(() => this.queue);
    effect(
      () => {
        if (this.auth.loading()) return;
        const person = this.auth.userId();
        untracked(() => (person ? this.follow(person) : this.leave()));
      },
      { injector: this.injector }
    );
  }

  value<T>(preference: Preference<T>): Signal<T> {
    return computed(() => this.current(preference));
  }

  /**
   * Holds at once, and is saved for a signed-in person. When that fails, the error is shown and what was there before is back.
   * Resolves to whether it stayed. The app starts again after a change of the language.
   */
  async set<T>(preference: Preference<T>, value: T): Promise<boolean> {
    const { key } = preference;
    const person = this.auth.userId();
    this.put(key, value);
    if (key !== LANGUAGE.key) this.show({ [key]: value });
    const saved = !person || (await this.save(key, value));
    if (person !== this.auth.userId()) return false;
    // Only the last edit for this key should change the page. A failed earlier edit isn't a rollback target.
    if (this.saving.has(key) || this.copy().values[key] !== value) return saved;
    if (!saved) {
      this.put(key, key === LANGUAGE.key ? undefined : this.kept[key]);
      if (key === THEME.key)
        this.show({ theme: THEME.read(this.kept[key]) ?? this.config.branding.theme ?? 'dark' });
      return false;
    }
    if (this.show({ [key]: value })) return true;
    // The server accepted the language, but storage is blocked. Fall back to the one actually shown here.
    this.put(key, undefined);
    return false;
  }

  /** Asks the server again, after `error`. */
  load(): Promise<void> {
    const person = this.auth.userId();
    if (!person) return Promise.resolve();
    this.state.set('loading');
    return this.next(async () => {
      if (person !== this.auth.userId()) return;
      try {
        const kept = await firstValueFrom(this.http.get<Values>(PATH, inlineErrors()));
        if (person !== this.auth.userId()) return;
        this.kept = kept;
      } catch (error) {
        if (person !== this.auth.userId()) return;
        this.reason.set(errorMessage(error));
        this.state.set('error');
        return;
      }
      if (person !== this.auth.userId()) return;
      const own = Object.entries(this.copy().values).filter(
        ([key]) => this.saving.has(key) || !Object.hasOwn(this.kept, key)
      );
      this.write({ person, values: { ...this.kept, ...Object.fromEntries(own) } });
      this.state.set('ready');
      // Chosen here before they signed in. Nobody waits for it, so a failure is no message.
      for (const [key, value] of own)
        if (!this.saving.has(key)) void this.save(key, value, inlineErrors());
      const values = this.copy().values;
      // Wait for an in-flight language choice before reloading the app.
      if (this.saving.has(LANGUAGE.key)) this.show({ theme: values[THEME.key] });
      else if (!this.show(values)) this.put(LANGUAGE.key, undefined);
    });
  }

  private follow(person: string): void {
    const { person: owner, values } = this.copy();
    this.write({ person, values: owner === null || owner === person ? values : {} });
    if (owner !== null && owner !== person) this.resetAppearance();
    this.kept = this.copy().values;
    void this.load();
  }

  private leave(): void {
    if (this.copy().person !== null) {
      this.write({ person: null, values: {} });
      this.resetAppearance();
    }
    this.kept = {};
    this.state.set('device');
  }

  /** Early startup reads these keys before it knows who is signed in. Drop them along with the previous person's copy. */
  private resetAppearance(): void {
    chooseTheme(this.config, this.document, null);
    const theme = this.config.branding.theme ?? 'dark';
    const changed = this.shown()['language'];
    this.shown.set({ theme, language: '' });
    if (
      this.window &&
      keepLanguage(this.config, '', this.window) &&
      changed &&
      !showsLanguage(this.config, '', this.document) &&
      !this.unsaved.any()
    ) {
      this.window.location.reload();
    }
  }

  private current<T>({ key, read, fallback }: Preference<T>): T {
    const values = this.copy().values;
    const shown = this.shown();
    const value = Object.hasOwn(values, key)
      ? values[key]
      : Object.hasOwn(shown, key)
        ? shown[key]
        : undefined;
    return read(value) ?? fallback;
  }

  private save(key: string, value: unknown, options = {}): Promise<boolean> {
    const person = this.auth.userId();
    this.saving.set(key, (this.saving.get(key) ?? 0) + 1);
    return this.next(async () => {
      try {
        if (person !== this.auth.userId()) return false;
        const url = `${PATH}/${encodeURIComponent(key)}`;
        await firstValueFrom(this.http.put(url, { value }, options));
        if (person !== this.auth.userId()) return false;
        this.kept = { ...this.kept, [key]: value };
        return true;
      } catch {
        return false;
      } finally {
        const left = this.saving.get(key)! - 1;
        if (left) this.saving.set(key, left);
        else this.saving.delete(key);
      }
    });
  }

  private next<T>(task: () => Promise<T>): Promise<T> {
    const done = this.queue.then(task);
    // One that fails must not hold up what comes after it.
    this.queue = done.catch(() => undefined);
    return done;
  }

  /** Lets the page have the theme and the language of these. False when the browser can't keep the language. */
  private show(values: Values): boolean {
    const { config, document, window } = this;
    const theme = THEME.read(values[THEME.key]);
    if (theme && theme !== this.shown()['theme'] && config.branding.allowUserTheme) {
      chooseTheme(config, document, theme);
      this.shown.update((shown) => ({ ...shown, theme }));
    }
    const language = LANGUAGE.read(values[LANGUAGE.key]);
    if (language === null || language === this.shown()['language']) return true;
    if (localeChoice(config, document).options.length < 2) return true;
    if (!window || !keepLanguage(config, language, window)) return false;
    this.shown.update((shown) => ({ ...shown, language }));
    // An app speaks one language from its start to its end. Work that isn't saved comes first: it changes the next time.
    if (!showsLanguage(config, language, document) && !this.unsaved.any()) window.location.reload();
    return true;
  }

  private put(key: string, value: unknown): void {
    const { person, values } = this.copy();
    const next = { ...values };
    if (value === undefined) delete next[key];
    else next[key] = value;
    this.write({ person, values: next });
  }

  private write(copy: Copy): void {
    this.copy.set(copy);
    try {
      this.window?.localStorage.setItem(this.key, JSON.stringify(copy));
    } catch {
      // It still holds for this page: storage can be unavailable.
    }
  }

  private read(): Copy {
    try {
      const { person, values } = JSON.parse(this.window?.localStorage.getItem(this.key) ?? '');
      if (typeof values === 'object' && values) return { person: person ?? null, values };
    } catch {
      // Nothing was kept, or nothing that this version can read.
    }
    return { person: null, values: {} };
  }
}
