# Design integration

`@jagveerllc/design` contains CSS and a token dictionary. Choose one of the three entry points below. They all include the semantic defaults. The optional instance stylesheet is an override and requires the Tailwind bridge.

| Host | Import | Effect |
| --- | --- | --- |
| Existing design system or documentation | `@jagveerllc/design/tokens.css` | Defines `--jv-*` custom properties only |
| Static website | `@jagveerllc/design/controls.css` | Adds opt-in controls, keyboard focus and motion preferences |
| Angular application or Tailwind 4 site | `@jagveerllc/design/tailwind.css` | Registers the application utilities, global shell, print and contrast rules |

## Plain CSS

```css
@import '@jagveerllc/design/controls.css';

:root {
  --jv-accent: #34e0bb;
  --jv-accent-hover: #51f7d0;
  --jv-on-accent: #02201a;
  --jv-focus-color: var(--jv-accent);
  --page-bg: var(--jv-canvas);
  --page-text: var(--jv-fg);
}

body {
  background: var(--page-bg);
  color: var(--page-text);
}
```

```html
<html lang="en" data-jv-focus data-jv-controls data-jv-motion>
  <head><title>Example</title></head>
  <body>
    <nav aria-label="Main">
      <a class="nav-link" href="/" aria-current="page">Home</a>
      <a class="btn btn-primary" href="/start/">Get started</a>
    </nav>
  </body>
</html>
```

Put any subset of the three attributes on the specific ancestor that needs them. For example, an existing site can adopt keyboard and motion behavior while retaining its own button and navigation layout. A documentation theme can import only tokens and adjust its own light and dark mappings. Check foreground contrast against the actual surface for each theme. All fonts and brand assets come from the host.

## Angular with Tailwind 4

For an application with its global stylesheet in `src/styles.css` and both Jagveer packages installed in the application directory, keep the following order.

```css
@import 'tailwindcss';
@import '@jagveerllc/design/tailwind.css';
@import '@jagveerllc/design/instance.css';
@source '../node_modules/@jagveerllc/platform/fesm2022/*.mjs';

:root {
  --accent: #06b6d4;
  --accent-hover: #22d3ee;
  --on-accent: #03161b;
  --accent-fg: #22d3ee;
}
```

In light mode each product keeps its own button colour, and accent text needs a darker tone. Set it after the rules above, with at least 4.5:1 against `--color-surface-3`:

```css
:root[data-theme='light'] {
  --accent-fg: #036475;
}
```

Without it, `instance.css` mixes one from `--accent`. A product whose button colour is nearly white sets `--accent`, `--accent-hover` and `--on-accent` there too. Use `--accent-fg`, not `--accent`, for text, thin lines and icons, and never a fixed white or black tint such as `bg-white/5` for a hover: use `bg-fg/5`.

Each app has the same six colours for data, `data-1` to `data-6` (`bg-data-1`, `var(--color-data-1)`), on both themes. Give them to series in this order and never reuse one for a seventh. People with any kind of colour blindness can tell them apart in this order, but add a label or a legend anyway, and don't use them for text.

The edge of a field shows where to type, so `line-field` has at least 3:1 against every surface on both themes. `input`, `select` and `textarea` have it. A field that an app draws itself takes it too (`border-line-field`, `var(--color-line-field)`), and an app with surfaces of its own sets `--jv-line-field`, and `--color-line-field` for the light theme, to a colour with 3:1 against them. `line` and `line-strong` are for lines that only divide.

A picture, video, map or 3D scene that is dark on both themes goes into an element with `class="dark-area"`. Everything in it, the shared components included, uses the dark theme's colours.

Omit `instance.css` for sites without runtime theme selection. Include `@source` only when using the Angular package. Adjust the path if the dependency is hoisted. Tailwind excludes dependencies from automatic source detection, so verify the production build includes classes used solely by packaged components. A dialog, focusable menu, toast, selected navigation item and disabled button are useful fixtures.

## Fonts

`@jagveerllc/design/fonts.css` declares the kit's font families (Inter, Space Grotesk and JetBrains Mono) from `@fontsource-variable` files the host copies to `/fonts/` at build time. Add it to the global styles, copy every subset it names, and don't keep an own copy. A host that serves its fonts from somewhere else omits it.

## Upgrade checks

`npm run storybook:build` and `tests/storybook-smoke.mjs` render every kit control in each product's colours on the dark and the light theme and fail on text below AA contrast. Add a control there when you add one to the kit.

Run `npm run test -w @jagveerllc/design` from the packages repository. Change `tokens.css` and `tokens.json` together. The tests compare their values, verify aliases, check that standalone CSS stays framework-neutral and check text contrast. Treat changes to existing defaults or removal of tokens as breaking changes.

Test a packed artifact in the consumer, including its actual production stylesheet pipeline and prerendered output. Check widths of 360, 768 and 1440 CSS pixels. Verify focus visibility, active link states in forced colors, reduced motion, print, contrast, local fonts, brand overrides and the absence of external requests. Include the matching CSS source, notices and build inputs in the release review before distribution.
