import { Component, DOCUMENT, inject } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG } from '@jagveerllc/platform/config';
import { localeChoice } from '@jagveerllc/platform/i18n';
import {
  LANGUAGE,
  type Preference,
  Preferences,
  SINGLE_KEYS,
  THEME,
} from '@jagveerllc/platform/preferences';
import { AiModelChoice, HomeScreen, homeScreenLabel, modelLabel } from '@jagveerllc/platform/shell';
import { LoadErrorComponent } from '@jagveerllc/platform/ui';
import { SettingSelect } from './setting-select';
import { SettingSwitch } from './setting-switch';

/** `/settings`: what is the same in every app, the AI model of this one, and the home screen. */
@Component({
  selector: 'app-general-settings',
  imports: [LoadErrorComponent, SettingSelect, SettingSwitch],
  template: `
    <div class="page-header">
      <div>
        <h1 class="page-title" i18n>General</h1>
        <p class="page-subtitle">
          @if (auth.isAuthenticated()) {
            <ng-container i18n
              >Every change is saved at once, and holds wherever you sign in.</ng-container
            >
          } @else {
            <ng-container i18n
              >Every change is saved in this browser. Sign in to have your settings
              everywhere.</ng-container
            >
          }
        </p>
      </div>
    </div>
    @if (preferences.status() === 'error') {
      <app-load-error
        class="mb-6"
        compact
        message="Could not load your settings. This is what the browser has."
        i18n-message
        [detail]="preferences.error()"
        (retry)="preferences.load()"
      />
    }
    <section class="card" aria-labelledby="settings-every-app">
      <h2 class="card-title mb-4" id="settings-every-app" i18n>In every app</h2>
      @if (config.customization.branding.allowUserTheme) {
        <app-setting-select label="Theme" i18n-label [options]="themes" [preference]="theme" />
      }
      @if (locales.options.length > 1) {
        <app-setting-select
          [label]="locales.label"
          hint="The page loads again after a change."
          i18n-hint
          [options]="locales.options"
          [preference]="language"
        />
      }
      <app-setting-switch
        label="Shortcuts of a single key"
        i18n-label
        hint="Such as “?”. Turn them off if you control your device by voice or press keys by accident."
        i18n-hint
        [preference]="singleKeys"
      />
    </section>
    @if (ai.models.length > 1) {
      <section class="card mt-6" aria-labelledby="settings-this-app">
        <h2 class="card-title mb-4" id="settings-this-app" i18n>In {{ config.app.name }}</h2>
        <app-setting-select
          label="AI model"
          i18n-label
          hint="You can also change it where you ask."
          i18n-hint
          [options]="models"
          [preference]="ai.preference"
        />
      </section>
    }
    @if (homeScreen.way() !== 'none') {
      <section class="card mt-6" aria-labelledby="settings-home-screen">
        <h2 class="card-title" id="settings-home-screen" i18n>On your phone</h2>
        <div class="mt-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          @if (homeScreen.possible()) {
            <p class="min-w-0 flex-1 basis-64 text-sm text-fg-2" i18n>
              On your home screen, {{ config.app.name }} opens full screen under its own icon.
            </p>
            <button
              type="button"
              class="btn btn-secondary"
              (click)="homeScreen.add()"
              data-testid="settings-home-screen"
            >
              {{ homeScreenLabel }}
            </button>
          } @else {
            <p class="text-sm text-fg-2" data-testid="settings-home-screen" i18n>
              Open <strong class="font-medium text-fg">{{ host }}</strong> on your phone and choose
              “Add to home screen” in its menu. It then opens full screen under its own icon.
            </p>
          }
        </div>
      </section>
    }
  `,
})
export class GeneralSettings {
  protected readonly auth = inject(AuthService);
  protected readonly config = inject(PLATFORM_CONFIG);
  protected readonly preferences = inject(Preferences);
  protected readonly ai = inject(AiModelChoice);
  protected readonly homeScreen = inject(HomeScreen);
  protected readonly homeScreenLabel = homeScreenLabel();
  protected readonly host = inject(DOCUMENT).location.host;
  protected readonly locales = localeChoice(this.config.customization);
  protected readonly theme = THEME;
  protected readonly language: Preference<string> = {
    key: LANGUAGE.key,
    fallback:
      this.locales.options.find(({ value }) => value === this.locales.value)?.value ??
      this.config.customization.instance.defaultLocale ??
      this.locales.options[0]?.value ??
      '',
    read: (kept) => {
      const choice = LANGUAGE.read(kept);
      if (choice === null) return null;
      const selected = this.locales.options.find(({ value }) => value === choice);
      if (selected) return selected.value;
      // Accounts may have the region an app uses, while this app offers its language.
      return (
        this.locales.options.find(({ lang }) => lang === choice.toLowerCase().split('-')[0])
          ?.value ?? null
      );
    },
  };
  protected readonly singleKeys = SINGLE_KEYS;
  protected readonly themes = [
    { value: 'system', name: $localize`System` },
    { value: 'light', name: $localize`Light` },
    { value: 'dark', name: $localize`Dark` },
  ];
  protected readonly models = this.ai.models.map((model) => ({
    value: model.id,
    name: modelLabel(model),
  }));
}
