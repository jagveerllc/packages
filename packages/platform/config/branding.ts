import type { Customization, Theme } from './customization';

const faces = {
  system: 'system-ui, sans-serif',
  sans: "'Inter', system-ui, sans-serif",
  serif: 'Georgia, ui-serif, serif',
  mono: 'ui-monospace, monospace',
};

function preferenceKey(config: Customization) {
  return 'theme.' + config.instance.id;
}

export function selectedTheme(config: Customization, doc: Document): Theme {
  if (config.branding.allowUserTheme) {
    try {
      const stored = doc.defaultView?.localStorage.getItem(preferenceKey(config));
      if (stored === 'dark' || stored === 'light' || stored === 'system') return stored;
    } catch {
      /* Private browsing can disable storage. */
    }
  }
  return config.branding.theme ?? 'dark';
}

const channels = (color: string) =>
  [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));

// WCAG relative luminance. Compare black and white against the configured button fill.
function luminance(color: string): number {
  const [r, g, b] = channels(color).map((value) => {
    const n = value / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The configured colour as small text: the fill itself when it reads, else the same hue darker (on a light page) or
 * paler (on a dark one). Both limits keep 4.5:1 on every surface of the theme and on the accent's own tint.
 */
function accentText(color: string, light: boolean): string {
  const target = light ? 0 : 255;
  const mix = (step: number) =>
    '#' +
    channels(color)
      .map((value) => Math.round(value + ((target - value) * step) / 100))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('');
  for (let step = 0; step < 100; step += 2) {
    const l = luminance(mix(step));
    if (light ? l <= 0.105 : l >= 0.31) return step === 0 ? color : mix(step);
  }
  return mix(100);
}

function paint(config: Customization, doc: Document): void {
  const theme = selectedTheme(config, doc);
  const light =
    theme === 'light' ||
    (theme === 'system' &&
      !!doc.defaultView?.matchMedia?.('(prefers-color-scheme: light)').matches);
  const root = doc.documentElement;
  root.dataset['theme'] = light ? 'light' : 'dark';
  const accent = config.branding.accentColor;
  if (accent) {
    const l = luminance(accent);
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--on-accent', l > 0.179 ? '#000000' : '#ffffff');
    root.style.setProperty('--accent-hover', accent);
    root.style.setProperty('--accent-fg', accentText(accent, light));
  }
  // What a phone shows around the page: the browser's bar, or the status bar over an app on the home screen.
  const canvas = doc.defaultView?.getComputedStyle(root).getPropertyValue('--color-canvas').trim();
  if (canvas) meta(doc, 'name', 'theme-color', canvas);
}

function meta(doc: Document, attribute: 'property' | 'name', key: string, value?: string): void {
  if (!value) return;
  const tag =
    doc.head.querySelector<HTMLMetaElement>('meta[' + attribute + '="' + key + '"]') ??
    doc.createElement('meta');
  tag.setAttribute(attribute, key);
  tag.content = value;
  if (!tag.parentNode) doc.head.append(tag);
}

export function chooseTheme(config: Customization, doc: Document, theme: Theme | null): void {
  if (theme && !config.branding.allowUserTheme) return;
  try {
    if (theme === null) doc.defaultView?.localStorage.removeItem(preferenceKey(config));
    else doc.defaultView?.localStorage.setItem(preferenceKey(config), theme);
  } catch {
    /* Still apply the preference to this document. */
  }
  paint(
    {
      ...config,
      branding: {
        ...config.branding,
        allowUserTheme: false,
        theme: theme ?? config.branding.theme,
      },
    },
    doc
  );
}

/** Set the initial frame before routing. Immutable source attribution remains a separate app link. */
export function applyBranding(config: Customization, doc: Document = globalThis.document): void {
  const { instance, branding } = config;
  if (instance.name) doc.title = instance.name;
  meta(doc, 'property', 'og:title', instance.name);
  meta(doc, 'property', 'og:site_name', instance.name);
  meta(doc, 'name', 'description', instance.description ?? branding.tagline);
  meta(doc, 'property', 'og:description', instance.description ?? branding.tagline);
  if (branding.socialImage)
    meta(doc, 'property', 'og:image', new URL(branding.socialImage, doc.baseURI).href);
  if (branding.favicon) {
    for (const old of doc.head.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"]'))
      old.remove();
    const icon = doc.createElement('link');
    icon.rel = 'icon';
    icon.href = branding.favicon;
    doc.head.append(icon);
  }
  if (branding.fontFamily) {
    for (const key of ['--font-display', '--font-sans']) {
      doc.documentElement.style.setProperty(key, faces[branding.fontFamily]);
    }
  }
  if (branding.theme || branding.allowUserTheme || branding.accentColor) {
    paint(config, doc);
    doc.defaultView
      ?.matchMedia?.('(prefers-color-scheme: light)')
      .addEventListener('change', () => paint(config, doc));
  }
}
