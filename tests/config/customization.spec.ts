import {
  applyBranding,
  chooseTheme,
  selectedTheme,
  navigationItems,
  parseCustomization,
} from '@jagveerllc/platform/config';
import { preferredRegion } from '@jagveerllc/platform/i18n';

function contrast(a: string, b: string) {
  const [high, low] = [a, b]
    .map((color) =>
      [1, 3, 5]
        .map((at) => parseInt(color.slice(at, at + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    )
    .sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

describe('runtime customization', () => {
  const instance = { id: 'poetry', productId: 'ayrport', name: 'Poetry' };
  const raw = { version: 1, instance };
  const read = (input: object) => parseCustomization({ ...raw, ...input });
  afterEach(() => localStorage.removeItem('theme.poetry'));

  it('needs to know the instance and the schema', () => {
    expect(() => parseCustomization(undefined)).toThrow();
    expect(() => read({ version: 2 })).toThrow();
    expect(() => read({ instance: { ...instance, id: '../poetry' } })).toThrow();
    for (const productId of [undefined, false, null, 0, '']) {
      expect(() => read({ instance: { ...instance, productId } })).toThrow();
    }
  });

  it('only projects safe links, never private configuration, raw CSS or arbitrary scripts', () => {
    const config = read({
      operator: { subjects: ['private'] },
      branding: {
        logo: '//other.example/logo.svg',
        favicon: '/x/../file',
        socialImage: '/foo/%00',
        accentColor: '#fff; color:red',
        fontFamily: 'url(https://bad)',
      },
      links: {
        about: '/about',
        source: 'https://code.example/project',
        support: 'javascript:void(0)',
        private: '/private',
        terms: 'https://user:pass@bad.example',
      },
      navigation: {
        customLinks: [
          { label: 'Home', url: '/home' },
          { label: 'Bad', url: 'data:text/html,bad' },
        ],
      },
    });
    expect(Object.values(config.branding).filter(Boolean)).toHaveLength(0);
    expect(JSON.stringify(config)).not.toContain('private');
    expect(config.links.map((l) => l.url)).toEqual(['/about', 'https://code.example/project']);
    expect(config.navigation.customLinks).toEqual([{ label: 'Home', url: '/home' }]);
  });

  it('filters and orders only permitted destinations and does not mutate the source', () => {
    const config = read({
      navigation: { hidden: ['members'], order: ['billing', 'settings', 'chat', 'settings'] },
      features: { chat: false },
    });
    const original = ['home', 'members', 'settings', 'chat', 'help'];
    expect(navigationItems(config, original, (name) => name)).toEqual(['settings', 'home', 'help']);
    expect(original.length).toBe(5);
  });

  it('applies title and safe metadata, independent theme keys and contrasting text', () => {
    const doc = document.implementation.createHTMLDocument('Test');
    const base = doc.createElement('base');
    base.href = 'https://poetry.example/';
    doc.head.append(base);
    const config = read({
      branding: {
        theme: 'light',
        allowUserTheme: true,
        accentColor: '#112233',
        favicon: '/icon.svg',
        socialImage: '/card.png',
      },
    });
    applyBranding(config, doc);
    expect(doc.title).toBe('Poetry');
    expect(doc.head.querySelector('meta[property="og:image"]')?.getAttribute('content')).toBe(
      'https://poetry.example/card.png'
    );
    expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe('/icon.svg');
    expect(doc.documentElement.dataset['theme']).toBe('light');
    expect(doc.documentElement.style.getPropertyValue('--on-accent')).toBe('#ffffff');
    const previous = document.documentElement.dataset['theme'];
    chooseTheme(config, document, 'dark');
    expect(selectedTheme(config, document)).toBe('dark');
    expect(
      selectedTheme(
        read({
          instance: { ...instance, id: 'gallery' },
          branding: { allowUserTheme: true, theme: 'light' },
        }),
        document
      )
    ).toBe('light');
    if (previous) document.documentElement.dataset['theme'] = previous;
    else delete document.documentElement.dataset['theme'];
    for (const key of ['--accent', '--accent-hover', '--on-accent', '--accent-fg'])
      document.documentElement.style.removeProperty(key);
  });

  it('gives the bar around the page the colour of the page', () => {
    const css = document.createElement('style');
    css.textContent =
      ':root { --color-canvas: #000000; } [data-theme="light"] { --color-canvas: #ffffff; }';
    document.head.append(css);
    const bar = () => document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const config = read({ branding: { allowUserTheme: true } });
    chooseTheme(config, document, 'light');
    expect(bar()?.content).toBe('#ffffff');
    chooseTheme(config, document, 'dark');
    expect(bar()?.content).toBe('#000000');
    css.remove();
    bar()?.remove();
    delete document.documentElement.dataset['theme'];
  });

  it.each([
    // The product's own colours, a pale one and a dark one.
    '#06b6d4',
    '#00d4aa',
    '#6eb8ff',
    '#7c3aed',
    '#ffc16e',
    '#ff9e68',
    '#ffffff',
    '#001122',
  ])('keeps the hue of %s in readable accent text', (accentColor) => {
    const text = (theme: string) => {
      const doc = document.implementation.createHTMLDocument('Test');
      applyBranding(read({ branding: { theme, accentColor } }), doc);
      const style = doc.documentElement.style;
      expect(style.getPropertyValue('--accent')).toBe(accentColor);
      return style.getPropertyValue('--accent-fg');
    };
    expect(contrast(text('light'), '#e2e9f3')).toBeGreaterThan(4.5);
    expect(contrast(text('dark'), '#19212d')).toBeGreaterThan(4.5);
    if (accentColor === '#ffc16e') expect(text('light')).toBe('#705530');
    if (accentColor === '#ffc16e') expect(text('dark')).toBe(accentColor);
    if (accentColor === '#001122') expect(text('light')).toBe(accentColor);
  });

  it('uses a supported locale and only accepts valid time zones', () => {
    const site = read({
      instance: {
        ...instance,
        defaultLocale: 'de',
        supportedLocales: ['es-mx', 'en'],
        timeZone: 'America/New_York',
      },
    });
    expect(site.instance.defaultLocale).toBe('es-MX');
    expect(site.instance.timeZone).toBe('America/New_York');
    try {
      localStorage.setItem('locale.poetry', 'en');
      expect(preferredRegion(site)).toEqual({ locale: 'en', timeZone: 'America/New_York' });
      localStorage.setItem('locale.poetry', 'de');
      expect(preferredRegion(site).locale).toBe('es-MX');
    } finally {
      localStorage.removeItem('locale.poetry');
    }
    expect(
      read({ instance: { ...instance, timeZone: 'unknown' } }).instance.timeZone
    ).toBeUndefined();
  });
});

import { configureRegion, region } from '@jagveerllc/platform/i18n';

describe('per-document presentation', () => {
  it('isolates two simultaneous prerenders even when no browser storage is available', () => {
    const paris = document.implementation.createHTMLDocument();
    const sydney = document.implementation.createHTMLDocument();
    configureRegion(
      {
        instance: {
          id: 'poetry',
          supportedLocales: ['fr'],
          defaultLocale: 'fr',
          timeZone: 'Europe/Paris',
        },
      },
      paris
    );
    configureRegion(
      {
        instance: {
          id: 'films',
          supportedLocales: ['en'],
          defaultLocale: 'en',
          timeZone: 'Australia/Sydney',
        },
      },
      sydney
    );
    expect(region(paris)).toEqual({ locale: 'fr', timeZone: 'Europe/Paris' });
    expect(region(sydney)).toEqual({ locale: 'en', timeZone: 'Australia/Sydney' });
    configureRegion(undefined, paris);
    expect(region(paris)).toEqual({});
    expect(region(sydney).timeZone).toBe('Australia/Sydney');
  });
});

import wireResponse from '../../contracts/customization-v1.json';
import addresses from '../../contracts/instance-urls.json';

it('consumes the public .NET customization contract for a named deployment', () => {
  const config = parseCustomization(wireResponse);
  expect(config.instance).toMatchObject({ id: 'stories-east', productId: 'ayrport' });
  expect(config.features['processing']).toBe(false);
  expect(config.branding.logo).toBe('/assets/brand.svg');
  expect(config.links).toContainEqual({
    key: 'source',
    label: 'Source code',
    url: 'https://source.example.org/archive',
  });
});

describe('the addresses and IDs the server accepts', () => {
  const base = { version: 1, instance: { id: 'poetry', productId: 'ayrport' } };
  it.each(['assets', 'links'] as const)('%s are read the same way', (list) => {
    const read = (value: string) =>
      list === 'assets'
        ? parseCustomization({ ...base, branding: { logo: value } }).branding.logo
        : parseCustomization({ ...base, links: { home: value } }).links[0]?.url;
    for (const value of addresses[list].good) expect(read(value), value).toBeTruthy();
    for (const value of addresses[list].bad) expect(read(value), value).toBeUndefined();
  });

  it('IDs are read the same way', () => {
    const read = (id: string) => () =>
      parseCustomization({ version: 1, instance: { id, productId: 'ayrport' } });
    for (const id of addresses.ids.good) expect(read(id)().instance.id).toBe(id);
    for (const id of addresses.ids.bad) expect(read(id), id).toThrow();
  });
});
