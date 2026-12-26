import { Component, DOCUMENT, Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { AppLogo, PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { Dialog } from '@jagveerllc/platform/ui';

/** What Chrome, Edge and Samsung Internet hand over on Android, to be used once. TypeScript doesn't know it. */
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const offer = signal<InstallPrompt | null>(null);

/** The browser makes its offer once, often before the app has started. `startApp()` calls this first. */
export function catchInstallPrompt(window: Window): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    // The browser would show a bar of its own.
    event.preventDefault();
    offer.set(event as InstallPrompt);
  });
}

/**
 * How the app gets onto the home screen from here:
 *
 * - `none`: it was opened from there, or the page has no manifest.
 * - `prompt`: the browser asks the person itself.
 * - `apple` and `android`: the person does it in the browser's menu, and the app shows the steps.
 * - `computer`: not on this device.
 */
export type HomeScreenWay = 'none' | 'prompt' | 'apple' | 'android' | 'computer';

const DAY = 24 * 60 * 60 * 1000;

/**
 * The app on the home screen of a phone or tablet, where it opens full screen under its own icon. `index.html` needs
 * `<link rel="manifest" href="/api/manifest.webmanifest" />`. The frame has the button and the suggestion.
 */
@Injectable({ providedIn: 'root' })
export class HomeScreen {
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView;
  /** When the person first came with this browser, then `done` once they have answered the suggestion. */
  private readonly key = `${inject(PLATFORM_CONFIG).customization.instance.id}.homeScreen`;
  private readonly added = signal(false);
  private readonly device = this.find();
  private readonly explaining = signal(false);
  private readonly returned = signal(this.cameBack());

  readonly way = computed<HomeScreenWay>(() => {
    if (this.added() || this.device === 'none') return 'none';
    return this.device === 'android' && offer() ? 'prompt' : this.device;
  });
  /** Whether {@link add} does something here. */
  readonly possible = computed(() => !['none', 'computer'].includes(this.way()));
  /** Whether to suggest it: once, to somebody who has come back on another day. */
  readonly suggested = computed(() => this.possible() && this.returned());
  /** Whether `<app-home-screen-steps>` is open. */
  readonly explained = this.explaining.asReadonly();

  constructor() {
    this.window?.addEventListener('appinstalled', () => this.added.set(true));
  }

  /** Lets the browser ask, or shows the steps. Call it from a click: the browser asks at no other time. */
  async add(): Promise<void> {
    this.answer();
    const prompt = this.way() === 'prompt' && offer();
    if (!prompt) return this.explaining.set(true);
    offer.set(null);
    // It was used before, in this page or by the browser.
    await prompt.prompt().catch(() => this.explaining.set(true));
  }

  /** The person has seen the steps. */
  close(): void {
    this.explaining.set(false);
  }

  /** The person has answered the suggestion, and doesn't get it again. */
  answer(): void {
    this.returned.set(false);
    this.storage((storage) => storage.setItem(this.key, 'done'));
  }

  private find(): Exclude<HomeScreenWay, 'prompt'> {
    const view = this.window;
    if (!view || !this.document.querySelector('link[rel="manifest"]')) return 'none';
    if (view.matchMedia?.('(display-mode: standalone)').matches) return 'none';
    const { navigator } = view;
    // Other iOS browsers can omit the Safari standalone flag.
    if ('standalone' in navigator) return navigator.standalone ? 'none' : 'apple';
    if (
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
    )
      return 'apple';
    return /Android/.test(navigator.userAgent) ? 'android' : 'computer';
  }

  private cameBack(): boolean {
    if (this.device === 'none' || this.device === 'computer') return false;
    return !!this.storage((storage) => {
      const first = storage.getItem(this.key);
      if (first === null) storage.setItem(this.key, String(Date.now()));
      return first !== null && first !== 'done' && Date.now() - Number(first) >= DAY;
    });
  }

  /** Storage can be refused. Then nothing is suggested. */
  private storage<T>(use: (storage: Storage) => T): T | null {
    try {
      return this.window ? use(this.window.localStorage) : null;
    } catch {
      return null;
    }
  }
}

const SHARE =
  'M9 8.25H7.5a2.25 2.25 0 00-2.25 2.25v9a2.25 2.25 0 002.25 2.25h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25H15m0-3l-3-3m0 0l-3 3m3-3V15';
const PLUS = 'M12 8v8m-4-4h8M6 21h12a3 3 0 003-3V6a3 3 0 00-3-3H6a3 3 0 00-3 3v12a3 3 0 003 3z';
const MORE =
  'M12 6.75a.75.75 0 110-1.5.75.75 0 010 1.5zm0 6a.75.75 0 110-1.5.75.75 0 010 1.5zm0 6a.75.75 0 110-1.5.75.75 0 010 1.5z';
const DONE = 'M4.5 12.75l6 6 9-13.5';

interface Step {
  icon: string;
  text: string;
  hint?: string;
}

/** How to put the app on the home screen with this device's browser. `<app-root>` shows it once {@link HomeScreen.add} asks. */
@Component({
  selector: 'app-home-screen-steps',
  imports: [AppLogo, Dialog],
  host: { class: 'contents' },
  template: `
    @if (homeScreen.explained()) {
      <app-dialog
        [heading]="heading"
        [detail]="detail"
        testId="home-screen-steps"
        (closed)="homeScreen.close()"
      >
        <div class="dialog-body">
          <ol class="space-y-4">
            @for (step of steps; track step.text) {
              <li class="flex items-start gap-3">
                <span
                  class="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-2 text-accent-fg"
                  aria-hidden="true"
                >
                  <svg
                    class="size-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    stroke-width="1.6"
                  >
                    <path stroke-linecap="round" stroke-linejoin="round" [attr.d]="step.icon" />
                  </svg>
                </span>
                <span class="min-w-0 pt-1.5">
                  <span class="block font-medium text-fg">{{ step.text }}</span>
                  @if (step.hint) {
                    <span class="block text-sm text-fg-2">{{ step.hint }}</span>
                  }
                </span>
              </li>
            }
          </ol>
          <div class="mt-5 flex items-center gap-3 border-t border-line pt-4 text-sm text-fg-2">
            <app-logo class="size-9" />
            <p class="min-w-0">{{ note() }}</p>
          </div>
        </div>
      </app-dialog>
    }
  `,
})
export class HomeScreenSteps {
  protected readonly homeScreen = inject(HomeScreen);
  private readonly auth = inject(AuthService);
  private readonly apple = this.homeScreen.way() === 'apple';
  private readonly name = inject(PLATFORM_CONFIG).app.name;
  protected readonly heading = $localize`Add ${this.name}:app: to your home screen`;
  protected readonly detail = $localize`It opens full screen there, under its own icon.`;
  protected readonly steps: readonly Step[] = this.apple
    ? [
        {
          icon: SHARE,
          text: $localize`Tap Share`,
          hint: $localize`Safari may have it behind the ••• next to the address.`,
        },
        { icon: PLUS, text: $localize`Scroll down and tap “Add to Home Screen”` },
        {
          icon: DONE,
          text: $localize`Tap Add`,
          hint: $localize`Leave “Open as Web App” on if you see it.`,
        },
      ]
    : [
        { icon: MORE, text: $localize`Open your browser’s menu` },
        { icon: PLUS, text: $localize`Tap “Add to Home screen” or “Install app”` },
        { icon: DONE, text: $localize`Confirm it` },
      ];
  protected readonly note = computed(() => {
    if (!this.apple) return $localize`If you can’t find a step, open this page in Chrome.`;
    // The app on the home screen shares nothing with the browser.
    return this.auth.isAuthenticated()
      ? $localize`Sign in once more when you open it there. If you can’t find a step, open this page in Safari.`
      : $localize`If you can’t find a step, open this page in Safari.`;
  });
}

/** The suggestion to put the app on the home screen. `AppShell` shows it above the page, and so does a frame of an app's own. */
@Component({
  selector: 'app-home-screen-suggestion',
  imports: [AppLogo],
  host: { class: 'contents' },
  template: `
    @if (homeScreen.suggested()) {
      <section
        class="flex items-center gap-3 border-b border-line bg-surface px-4 py-2.5"
        [attr.aria-label]="words.add"
        data-testid="home-screen-suggestion"
      >
        <app-logo class="size-9" />
        <p class="min-w-0 flex-1 text-sm text-fg">{{ words.text }}</p>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          (click)="homeScreen.add()"
          data-testid="home-screen-add"
          i18n
        >
          Add
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-icon btn-sm -mr-2"
          (click)="homeScreen.answer()"
          aria-label="Not now"
          i18n-aria-label
          data-testid="home-screen-dismiss"
        >
          <svg
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </section>
    }
  `,
})
export class HomeScreenSuggestion {
  protected readonly homeScreen = inject(HomeScreen);
  private readonly name = inject(PLATFORM_CONFIG).app.name;
  protected readonly words = {
    add: homeScreenLabel(),
    text: $localize`Put ${this.name}:app: on your home screen, and open it like an app.`,
  };
}

/** What the button is called wherever it is. Read when a component is created, once the language is known. */
export const homeScreenLabel = () => $localize`Add to home screen`;
