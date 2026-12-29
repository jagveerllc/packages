// Keep this module deployment-neutral. It runs before Angular and the translation bundles.
export type Theme = 'light' | 'dark' | 'system';
export interface InstanceLink {
  label: string;
  url: string;
  /** Which of the instance's own links it is: `terms`, `privacy`, `support`. A custom link has none. */
  key?: string;
}
export interface Customization {
  version: 1;
  instance: {
    id: string;
    productId: string;
    name?: string;
    description?: string;
    defaultLocale?: string;
    supportedLocales: string[];
    timeZone?: string;
  };
  branding: {
    logo?: string;
    favicon?: string;
    socialImage?: string;
    tagline?: string;
    accentColor?: string;
    theme?: Theme;
    allowUserTheme: boolean;
    fontFamily?: 'system' | 'sans' | 'serif' | 'mono';
  };
  navigation: {
    landingPage?: string;
    order: string[];
    hidden: string[];
    showWorkspaceSwitcher: boolean;
    showPoweredBy: boolean;
    customLinks: InstanceLink[];
  };
  links: InstanceLink[];
  features: Record<string, boolean>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-zA-Z0-9_-]{0,63}$/.test(value);
}
function ids(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(identifier))] : [];
}

// The server refuses to start with a value these rules drop (InstanceConfigurationReader). contracts/instance-urls.json
// holds the shared list of good and bad values: change both sides and the list together.
function localPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 1024 &&
    /^\/(?:[a-zA-Z0-9._~-]+\/)*[a-zA-Z0-9._~-]*$/.test(value) &&
    !value.split('/').some((segment) => segment === '.' || segment === '..')
  );
}
/** Keep images same-origin. Never interpret an authority, traversal or encoded path as an asset. */
export function assetPath(value: unknown): string | undefined {
  return localPath(value) && !value.endsWith('/') ? value : undefined;
}
function operatorUrl(value: unknown): string | undefined {
  if (localPath(value)) return value;
  if (typeof value === 'string' && /^mailto:[a-z0-9._+-]+@[a-z0-9.-]+$/i.test(value)) return value;
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)) return;
  if (/[\s\\<>"\p{Cc}]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    /* Omit a malformed optional link. */
  }
  return;
}
function locale(value: unknown): string | undefined {
  try {
    return typeof value === 'string' ? Intl.getCanonicalLocales(value)[0] : undefined;
  } catch {
    return;
  }
}
function timeZone(value: unknown): string | undefined {
  try {
    if (typeof value === 'string')
      return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    /* Unsupported time zone. */
  }
  return;
}
/** In the order of the footer. Read when a link is shown: the configuration comes before the language. */
const labels: Record<string, () => string> = {
  home: () => $localize`Home`,
  about: () => $localize`About`,
  contact: () => $localize`Contact`,
  documentation: () => $localize`Documentation`,
  communityGuidelines: () => $localize`Community guidelines`,
  terms: () => $localize`Terms`,
  privacy: () => $localize`Privacy`,
  support: () => $localize`Support`,
  // The choice about analytics on the instance's website. The server adds it when it measures.
  preferences: () => $localize`Preferences`,
  source: () => $localize`Source code`,
};

/** Reads only the presentation settings it knows. Throws when the block doesn't say which instance this is. */
export function parseCustomization(raw: unknown): Customization {
  const block = record(raw);
  const instance = record(block['instance']);
  const id = instance['id'];
  const productId = instance['productId'];
  if (
    block['version'] !== 1 ||
    typeof id !== 'string' ||
    !/^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(id) ||
    !identifier(productId)
  ) {
    throw new Error('Unsupported customization version or instance identity');
  }
  const branding = record(block['branding']);
  const nav = record(block['navigation']);
  const theme = branding['theme'];
  const font = branding['fontFamily'];
  const accent = text(branding['accentColor']);
  const languages = instance['supportedLocales'];
  const supportedLocales = Array.isArray(languages)
    ? languages.map(locale).filter((tag): tag is string => !!tag)
    : [];
  const requested = locale(instance['defaultLocale']);
  const customLinks = nav['customLinks'];
  const links: InstanceLink[] = [];
  const urls = record(block['links']);
  for (const [key, label] of Object.entries(labels)) {
    const url = Object.hasOwn(urls, key) ? operatorUrl(urls[key]) : undefined;
    if (!url) continue;
    links.push({
      key,
      get label() {
        return label();
      },
      url,
    });
  }
  const features = Object.fromEntries(
    Object.entries(record(block['features'])).filter(
      (pair): pair is [string, boolean] => identifier(pair[0]) && typeof pair[1] === 'boolean'
    )
  );
  return {
    version: 1,
    instance: {
      id,
      productId,
      name: text(instance['name']),
      description: text(instance['description']),
      defaultLocale:
        requested && (!supportedLocales.length || supportedLocales.includes(requested))
          ? requested
          : supportedLocales[0],
      supportedLocales,
      timeZone: timeZone(instance['timeZone']),
    },
    branding: {
      logo: assetPath(branding['logo']),
      favicon: assetPath(branding['favicon']),
      socialImage: assetPath(branding['socialImage']),
      tagline: text(branding['tagline']),
      accentColor: accent && /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : undefined,
      theme: theme === 'dark' || theme === 'light' || theme === 'system' ? theme : undefined,
      allowUserTheme: branding['allowUserTheme'] === true,
      fontFamily:
        font === 'system' || font === 'sans' || font === 'serif' || font === 'mono'
          ? font
          : undefined,
    },
    navigation: {
      landingPage: identifier(nav['landingPage']) ? nav['landingPage'] : undefined,
      order: ids(nav['order']),
      hidden: ids(nav['hidden']),
      showWorkspaceSwitcher: nav['showWorkspaceSwitcher'] !== false,
      showPoweredBy: nav['showPoweredBy'] === true,
      customLinks: Array.isArray(customLinks)
        ? customLinks.flatMap((item) => {
            const label = text(record(item)['label']);
            const url = operatorUrl(record(item)['url']);
            return label && url ? [{ label, url }] : [];
          })
        : [],
    },
    links,
    features,
  };
}

/** Only narrow an application's own permission-aware list. Operator order never creates a link. */
export function navigationItems<T>(
  config: Customization,
  items: readonly T[],
  key: (item: T) => string
): T[] {
  const { hidden, order } = config.navigation;
  const ranks = new Map(order.map((id, index) => [id, index]));
  const rank = (item: T) => ranks.get(key(item)) ?? order.length;
  return items
    .filter((item) => !hidden.includes(key(item)) && config.features[key(item)] !== false)
    .sort((a, b) => rank(a) - rank(b));
}
