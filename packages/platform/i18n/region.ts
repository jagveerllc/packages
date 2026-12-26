export type Region = Readonly<{ locale?: string; timeZone?: string }>;

export interface RegionalConfig {
  instance: {
    id: string;
    defaultLocale?: string;
    supportedLocales: readonly string[];
    timeZone?: string;
  };
}

const presentation = Symbol('presentation-region');
type RegionalDocument = Document & { [presentation]?: Region };

/** Region preferences are scoped to each rendered document, including concurrent SSR requests. */
export function region(doc: Document | undefined = globalThis.document): Region {
  return (doc as RegionalDocument | undefined)?.[presentation] ?? {};
}

export function preferredRegion(
  config?: RegionalConfig,
  win: Window | null | undefined = globalThis.window
): Region {
  if (!config) return {};
  const { defaultLocale, supportedLocales, timeZone } = config.instance;
  const choice = win && keptLanguage(config, win);
  return {
    locale: choice && supportedLocales.includes(choice) ? choice : defaultLocale,
    timeZone,
  };
}

/** What the person chose in this browser: a value of `localeChoice`. */
export function keptLanguage(config: RegionalConfig, win: Window): string | null {
  try {
    return win.localStorage.getItem('locale.' + config.instance.id);
  } catch {
    return null;
  }
}

export function configureRegion(
  config?: RegionalConfig,
  doc: Document = globalThis.document
): void {
  if (doc) setRegion(preferredRegion(config, doc.defaultView), doc);
}

/** Call it before the first render. */
export function setRegion(value: Region, doc: Document = globalThis.document): void {
  (doc as RegionalDocument)[presentation] = Object.freeze({ ...value });
}

/** Keeps a choice of `localeChoice` for the app's next start. False when the browser has no storage. */
export function keepLanguage(config: RegionalConfig, choice: string, win: Window): boolean {
  const key = 'locale.' + config.instance.id;
  try {
    if (choice) win.localStorage.setItem(key, choice);
    else win.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
