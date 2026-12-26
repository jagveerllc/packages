import { getLocaleId } from '@angular/common';
import { clearTranslations } from '@angular/localize';
import {
  type Catalogs,
  configureRegion,
  keepLanguage,
  language,
  localeChoice,
  region,
  showsLanguage,
  startLanguage,
} from '@jagveerllc/platform/i18n';
import { roleName } from '@jagveerllc/platform/shell';

const catalog = (home: string) => async () => ({ default: { translations: { home } } });
const catalogs: Catalogs = { de: catalog('Startseite'), fr: catalog('Accueil') };

const instance = (supportedLocales: string[] = [], defaultLocale?: string) => ({
  instance: { id: 'poetry', supportedLocales, defaultLocale },
});

/** A window whose browser prefers `languages`, with this one's storage and a document of its own. */
function browser(...languages: string[]): Window {
  const document = window.document.implementation.createHTMLDocument('t');
  const win = {
    navigator: { languages },
    localStorage: window.localStorage,
    document,
  } as unknown as Window;
  Object.defineProperty(document, 'defaultView', { value: win });
  return win;
}

const names = (win: Window, config = instance()) =>
  localeChoice(config, win.document).options.map((option) => option.name);

describe('startLanguage', () => {
  afterEach(() => {
    clearTranslations();
    localStorage.clear();
    ($localize as { locale?: string }).locale = undefined;
  });

  it('shows the app in the browser’s language, with its dates', async () => {
    const win = browser('de-AT', 'en');
    await startLanguage(instance(), catalogs, win);
    expect(language(win.document)).toBe('de');
    expect(win.document.documentElement.lang).toBe('de');
    expect(region(win.document).locale).toBe('de');
    expect(getLocaleId('de')).toBe('de');
    expect($localize`:@@home:Home`).toBe('Startseite');
    // The library's own words come with it.
    expect(roleName('Owner')).toBe('Inhaber');
  });

  it.each([
    ['a language it doesn’t have', ['ja'], instance(), 'en', 'en-US'],
    [
      'the instance’s default after the browser’s',
      ['ja'],
      instance(['de-AT', 'fr'], 'fr'),
      'fr',
      'fr',
    ],
    ['the instance’s own variant', ['de'], instance(['de-AT', 'fr']), 'de', 'de-AT'],
    ['only what the instance allows', ['fr'], instance(['en-GB', 'de']), 'en', 'en-GB'],
  ])('chooses for %s', async (_, languages, config, shown, locale) => {
    const win = browser(...languages);
    await startLanguage(config, catalogs, win);
    expect([language(win.document), region(win.document).locale]).toEqual([shown, locale]);
  });

  it('prefers what the person chose, until they follow the browser again', async () => {
    const win = browser('de');
    expect(keepLanguage(instance(), 'fr', win)).toBe(true);
    await startLanguage(instance(), catalogs, win);
    expect(language(win.document)).toBe('fr');
    const choice = localeChoice(instance(), win.document);
    expect([choice.label, choice.value]).toEqual(['Langue', 'fr']);
    expect(names(win)).toEqual(['Automatique (Deutsch)', 'English', 'Deutsch', 'Français']);

    keepLanguage(instance(), '', win);
    await startLanguage(instance(), catalogs, win);
    expect(language(win.document)).toBe('de');
    expect(localeChoice(instance(), win.document).value).toBe('');
  });

  it('knows whether another choice would change what the page shows', async () => {
    const win = browser('de');
    await startLanguage(instance(), catalogs, win);
    const same = (choice: string) => showsLanguage(instance(), choice, win.document);
    expect([same(''), same('de'), same('de-AT'), same('fr')]).toEqual([true, true, true, false]);
    // An app that has only English, and the region of another app's language.
    const regions = instance(['en-US', 'en-GB'], 'en-GB');
    const english = browser('de');
    configureRegion(regions, english.document);
    const alike = (choice: string) => showsLanguage(regions, choice, english.document);
    expect([alike(''), alike('en-GB'), alike('fr'), alike('en-US')]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it('stays in English when a catalog doesn’t load', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const win = browser('de');
    await startLanguage(instance(), { de: () => Promise.reject(new Error('offline')) }, win);
    expect(language(win.document)).toBe('en');
    expect(report).toHaveBeenCalledOnce();
    report.mockRestore();
  });

  it('offers the instance’s regions in an app that has only English', async () => {
    const win = browser('de');
    const config = instance(['en-US', 'en-GB'], 'en-GB');
    expect(names(win, config)).toEqual(['en-US', 'en-GB']);
    expect(localeChoice(config, win.document).label).toBe('Region');
  });
});
