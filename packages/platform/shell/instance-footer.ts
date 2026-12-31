import { Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '@jagveerllc/platform/auth';
import { PLATFORM_CONFIG, type Theme } from '@jagveerllc/platform/config';
import { localeChoice } from '@jagveerllc/platform/i18n';
import { LANGUAGE, Preferences, THEME } from '@jagveerllc/platform/preferences';

/**
 * The instance's part of the page footer: its tagline, its help and policy links (`Navigation:CustomLinks`, then
 * `Links:*`), and for a visitor the pickers of the language (or region) and the theme. Whoever is signed in has them in
 * the settings. The layout puts the app's name and version before it.
 */
@Component({
  selector: 'app-instance-footer',
  host: { class: 'contents' },
  template: `
    @if (config.branding.tagline; as tagline) {
      <span class="text-fg-2">{{ tagline }}</span>
    }
    @if (links.length) {
      <nav class="flex flex-wrap gap-x-5 gap-y-1" aria-label="Help and policies" i18n-aria-label>
        @for (link of links; track $index) {
          <a
            [href]="link.url"
            [attr.target]="link.url.startsWith('https:') ? '_blank' : null"
            rel="noopener noreferrer"
            >{{ link.label }}</a
          >
        }
      </nav>
    }
    @if (visitor()) {
      @if (locales.options.length > 1) {
        <label class="inline-flex items-center gap-2">
          {{ locales.label }}
          <select
            #locale
            class="rounded-md border border-line-field bg-surface px-2 py-1 text-fg"
            (change)="changeLanguage(locale)"
            data-testid="locale"
          >
            @for (option of locales.options; track option.value) {
              <option
                [value]="option.value"
                [attr.lang]="option.lang"
                [selected]="option.value === locales.value"
              >
                {{ option.name }}
              </option>
            }
          </select>
        </label>
        @if (failed()) {
          <span role="alert" i18n>Browser storage is unavailable. Could not save the choice.</span>
        }
      }
      @if (config.branding.allowUserTheme) {
        <label class="inline-flex items-center gap-2">
          <ng-container i18n>Theme</ng-container>
          <select
            #picker
            class="rounded-md border border-line-field bg-surface px-2 py-1 text-fg"
            [value]="theme()"
            (change)="changeTheme($any(picker.value))"
          >
            <option value="system" i18n>System</option>
            <option value="light" i18n>Light</option>
            <option value="dark" i18n>Dark</option>
          </select>
        </label>
      }
    }
    @if (config.navigation.showPoweredBy) {
      <a href="https://jagveer.com" target="_blank" rel="noopener noreferrer" i18n
        >Powered by Jagveer</a
      >
    }
  `,
})
export class InstanceFooter {
  private readonly auth = inject(AuthService);
  private readonly preferences = inject(Preferences);
  protected readonly config = inject(PLATFORM_CONFIG).customization;
  protected readonly links = [...this.config.navigation.customLinks, ...this.config.links];
  protected readonly visitor = computed(() => !this.auth.loading() && !this.auth.userId());
  protected readonly theme = this.preferences.value(THEME);
  protected readonly locales = localeChoice(this.config);
  protected readonly failed = signal(false);

  protected async changeLanguage(select: HTMLSelectElement): Promise<void> {
    if (await this.preferences.set(LANGUAGE, select.value)) return;
    this.failed.set(true);
    select.value = this.locales.value;
  }

  protected changeTheme(theme: Theme): void {
    void this.preferences.set(THEME, theme);
  }
}
