import { registerLocaleData } from '@angular/common';
import { loadTranslations } from '@angular/localize';
import { type RegionalConfig, keptLanguage, region, setRegion } from './region';

/** The languages an app can come in, by the name each one has for itself. */
const LANGUAGES = { en: 'English', de: 'Deutsch', es: 'Español', fr: 'Français' };

export type Language = keyof typeof LANGUAGES;

/** What each language needs besides the app's catalog, loaded only when it is shown. */
const SHARED = {
  de: () =>
    Promise.all([import('./locale/messages.de.json'), import('@angular/common/locales/de')]),
  es: () =>
    Promise.all([import('./locale/messages.es.json'), import('@angular/common/locales/es')]),
  fr: () =>
    Promise.all([import('./locale/messages.fr.json'), import('@angular/common/locales/fr')]),
};

/** A catalog as `ng extract-i18n --format json` writes it: `src/locale/messages.<code>.json`. */
export interface Catalog {
  translations: Record<string, string>;
}

/** The app's catalogs: `{ de: () => import('./locale/messages.de.json') }`. English is in the code. */
export type Catalogs = Partial<
  Record<Exclude<Language, 'en'>, () => Promise<{ default: Catalog }>>
>;

const state = Symbol('presentation-language');
interface LanguageState {
  shown: Language;
  offered: readonly Language[];
}
type TranslatedDocument = Document & { [state]?: LanguageState };

const languageOf = (tag: string) => tag.toLowerCase().split('-')[0];

/** The language the app is shown in. */
export function language(doc: Document = globalThis.document): Language {
  return (doc as TranslatedDocument)[state]?.shown ?? 'en';
}

/**
 * Shows the app in the language the person chose, else the first of their browser's that it has, else the instance's own.
 * Dates and numbers follow it. It comes first in what `startApp` calls, before the app's code is imported, so that
 * every `$localize` and `i18n` in it comes out translated. The app stays in English when a catalog doesn't load.
 */
export async function startLanguage(
  config: RegionalConfig,
  catalogs: Catalogs,
  win: Window = window
): Promise<void> {
  const doc = win.document as TranslatedDocument;
  const { instance } = config;
  const allowed = instance.supportedLocales.map(languageOf);
  const offered = (['en', ...Object.keys(catalogs)] as Language[]).filter(
    (code) => !allowed.length || allowed.includes(code)
  );
  let shown = wanted(config, offered, keptLanguage(config, win), win);
  if (shown !== 'en') {
    try {
      const [app, [shared, data]] = await Promise.all([catalogs[shown]!(), SHARED[shown]()]);
      loadTranslations({ ...shared.default.translations, ...app.default.translations });
      registerLocaleData(data.default);
    } catch (error) {
      console.error(`The ${shown} translations did not load`, error);
      shown = 'en';
    }
  }
  doc[state] = { shown, offered };
  doc.documentElement.lang = shown;
  // The instance's own variant of the language decides how dates look: en-GB, de-AT.
  const locale =
    instance.supportedLocales.find((tag) => languageOf(tag) === shown) ??
    (shown === 'en' ? 'en-US' : shown);
  // Angular's LOCALE_ID.
  ($localize as { locale?: string }).locale = locale;
  setRegion({ ...region(doc), locale }, doc);
}

function wanted(
  { instance }: RegionalConfig,
  offered: readonly Language[],
  choice: string | null,
  win: Window
): Language {
  const tags = [choice, ...win.navigator.languages, instance.defaultLocale];
  for (const tag of tags) {
    const code = tag && (languageOf(tag) as Language);
    if (code && offered.includes(code)) return code;
  }
  return offered[0] ?? 'en';
}

export interface LocaleChoice {
  label: string;
  /** What is chosen now. */
  value: string;
  /** `keepLanguage` takes the value of one. An empty one follows the browser. */
  options: readonly { value: string; name: string; lang?: string }[];
}

/**
 * What people can choose: the app's languages, or, in an app that has only English, the instance's regions for dates and
 * numbers.
 */
export function localeChoice(
  config: RegionalConfig,
  doc: Document = globalThis.document
): LocaleChoice {
  const { offered, shown } = (doc as TranslatedDocument)[state] ?? { offered: [], shown: 'en' };
  if (offered.length < 2) {
    return {
      label: $localize`Region`,
      value: region(doc).locale ?? '',
      options: config.instance.supportedLocales.map((tag) => ({ value: tag, name: tag })),
    };
  }
  const win = doc.defaultView;
  const choice = win && keptLanguage(config, win);
  const browsers = LANGUAGES[win ? wanted(config, offered, null, win) : shown];
  return {
    label: $localize`Language`,
    // Another app may have offered a region of the language.
    value: offered.find((code) => code === (choice && languageOf(choice))) ?? '',
    options: [
      { value: '', name: $localize`Automatic (${browsers}:language:)` },
      ...offered.map((code) => ({ value: code, name: LANGUAGES[code], lang: code })),
    ],
  };
}

/** Whether the app would look as it does now, had it started with this choice. */
export function showsLanguage(
  config: RegionalConfig,
  choice: string,
  doc: Document = globalThis.document
): boolean {
  const { offered, shown } = (doc as TranslatedDocument)[state] ?? { offered: [], shown: 'en' };
  if (offered.length > 1 && doc.defaultView)
    return wanted(config, offered, choice, doc.defaultView) === shown;
  const { supportedLocales, defaultLocale } = config.instance;
  return (supportedLocales.includes(choice) ? choice : defaultLocale) === region(doc).locale;
}
