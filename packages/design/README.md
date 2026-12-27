# @jagveerllc/design

The colors, sizes and controls that the Jagveer applications and websites share, as CSS without JavaScript.

```bash
npm install --save-exact @jagveerllc/design
```

Import one of these three. Each has the tokens and their defaults in it.

- `tokens.css`: only the custom properties of `tokens.json`, all with a prefix.
- `controls.css`: controls for pages without a framework. `data-jv-controls` on a container gives `.nav-link` and `.btn` (with
  `.btn-primary`, `.btn-secondary` or `.btn-ghost`) their look, `data-jv-focus` its links and the keyboard's focus, and
  `data-jv-motion` follows the wish for reduced motion. Set `--jv-accent`, `--jv-accent-hover`, `--jv-on-accent` and
  `--jv-focus-color` to your colors.
- `tailwind.css`: everything for an application with Tailwind 4. Import it after `tailwindcss`, and set the accent's variables on
  the root element. An application whose theme is set at runtime imports `instance.css` after it.

`fonts.css` adds the three font families, whose files the application serves itself.

The guide is [docs/design.md](https://github.com/jagveerllc/packages/blob/main/docs/design.md). Licensed under AGPL-3.0-only. See
LICENSE and NOTICE for source and attribution.
